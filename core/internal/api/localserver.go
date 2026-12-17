package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
)

// NewLocalHandler serves the three /v1 rows of routes(d, …), each with Scope API, behind localGate.
func NewLocalHandler(d Deps, keys interface{ Matches(string) bool }, port int) http.Handler {
	var rows []Route
	for _, rt := range routes(d, newTokens(d.Token)) {
		if strings.HasPrefix(rt.Path, "/v1/") {
			rt.Scope = API
			rows = append(rows, rt)
		}
	}
	return localGate(keys, port, newMux(rows, d.Logger))
}

// localGate is the local listener's gate. Like the main gate it stops other PCs and DNS rebinding; unlike it, it
// refuses every web page, since only programs call the local API (decision 103), and takes only the api key.
func localGate(keys interface{ Matches(string) bool }, port int, next http.Handler) http.Handler {
	hosts := []string{fmt.Sprintf("127.0.0.1:%d", port), fmt.Sprintf("localhost:%d", port)}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !fromLoopback(r.RemoteAddr) {
			writeError(w, r, &Error{Status: http.StatusForbidden, Code: "forbidden_remote", Message: "requests must come from this PC"})
			return
		}
		if !slices.Contains(hosts, r.Host) {
			writeError(w, r, &Error{Status: http.StatusForbidden, Code: "forbidden_host", Message: "unexpected Host header"})
			return
		}
		if len(r.Header.Values("Origin")) > 0 {
			writeError(w, r, &Error{Status: http.StatusForbidden, Code: "forbidden_origin", Message: "web pages may not call the local API"})
			return
		}
		tok, ok := strings.CutPrefix(strings.TrimSpace(r.Header.Get("Authorization")), "Bearer ")
		if !ok || !keys.Matches(tok) {
			writeError(w, r, &Error{Status: http.StatusUnauthorized, Code: "unauthorized", Message: "missing or wrong token"})
			return
		}
		next.ServeHTTP(w, r.WithContext(withScope(r.Context(), API)))
	})
}

// LocalKeys is the local API's key store; *APIKeys in production.
type LocalKeys interface {
	Get() string
	Ensure() (string, error)
	Rotate() (string, error)
	Matches(token string) bool
}

type LocalServerConfig struct {
	Settings    func() LocalAPISettings
	Keys        LocalKeys
	Handler     func(port int) http.Handler                      // main: NewLocalHandler(deps, keys, port)
	BaseContext context.Context                                  // every request's context, as the main server's
	Listen      func(network, addr string) (net.Listener, error) // nil = net.Listen
	Logger      *slog.Logger                                     // nil = discard
}

// LocalServer runs the local API's listener as the api section asks.
type LocalServer struct {
	c   LocalServerConfig
	log *slog.Logger

	mu     sync.Mutex
	srv    *http.Server // nil = not listening
	port   int          // srv's port
	err    string       // why it is on but not listening
	closed bool
}

func NewLocalServer(c LocalServerConfig) *LocalServer {
	if c.Listen == nil {
		c.Listen = net.Listen
	}
	if c.BaseContext == nil {
		c.BaseContext = context.Background()
	}
	log := c.Logger
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &LocalServer{c: c, log: log}
}

// Apply makes the listener match Settings(). A failure is tried again only by the next Apply.
func (s *LocalServer) Apply() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	set := s.c.Settings()
	if !set.Enabled {
		s.stop()
		s.err = ""
		return
	}
	if s.srv != nil && s.port == set.Port {
		return
	}
	s.stop()
	s.err = ""
	if _, err := s.c.Keys.Ensure(); err != nil {
		s.log.Warn("local api key could not be made", "err", err)
		s.err = "Couldn't create the API key."
		return
	}
	ln, err := s.c.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(set.Port)))
	if err != nil {
		if addrInUse(err) {
			s.err = fmt.Sprintf("Port %d is in use by another program.", set.Port)
		} else {
			s.err = fmt.Sprintf("Couldn't listen on port %d.", set.Port)
		}
		s.log.Warn("local api could not listen", "port", set.Port, "err", err)
		return
	}
	base := s.c.BaseContext
	srv := &http.Server{
		Handler:     s.c.Handler(set.Port),
		BaseContext: func(net.Listener) context.Context { return base },
	}
	s.srv, s.port = srv, set.Port
	go s.serve(srv, ln, set.Port)
	s.log.Info("local api listening", "port", set.Port)
}

// serve runs srv until it is closed; any other end leaves the local API off with an error.
func (s *LocalServer) serve(srv *http.Server, ln net.Listener, port int) {
	err := srv.Serve(ln)
	if errors.Is(err, http.ErrServerClosed) {
		return
	}
	s.log.Error("local api stopped", "port", port, "err", err)
	_ = srv.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.srv == srv {
		s.srv = nil
		s.err = "The local API stopped unexpectedly."
	}
}

// stop closes the running server and its open connections at once. s.mu is held.
func (s *LocalServer) stop() {
	if s.srv == nil {
		return
	}
	_ = s.srv.Close()
	s.srv = nil
}

// Close stops the listener; later Apply calls do nothing.
func (s *LocalServer) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	s.stop()
}

func (s *LocalServer) Status() LocalAPIStatus {
	set := s.c.Settings()
	keySet := s.c.Keys.Get() != ""
	s.mu.Lock()
	defer s.mu.Unlock()
	return LocalAPIStatus{Enabled: set.Enabled, Port: set.Port, Listening: s.srv != nil, Error: s.err, KeySet: keySet}
}

func (s *LocalServer) Key() (string, error) { return s.c.Keys.Ensure() }

func (s *LocalServer) RotateKey() (string, error) { return s.c.Keys.Rotate() }
