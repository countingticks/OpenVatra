package web

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	relayConnectTimeout = 20 * time.Second // the lookup and every address tried
	relayHeaderTimeout  = 10 * time.Second
)

// RelayConfig configures a Relay.
type RelayConfig struct {
	// Hosts sends these names to a server on this PC instead: name -> "127.0.0.1:port" (e2e tests only).
	Hosts map[string]string
}

// Relay is an HTTP proxy on 127.0.0.1 for the side panel's browser. It reaches public addresses only.
type Relay struct {
	hosts  map[string]string
	public *publicOnly
	// Tests replace both. connect dials one address, which was checked before and is checked again as it is dialled.
	lookup  func(ctx context.Context, host string) ([]netip.Addr, error)
	connect func(ctx context.Context, addr netip.AddrPort) (net.Conn, error)

	mu      sync.Mutex // taken before a session's own lock, never after it
	running *relaySession
}

// NewRelay builds a Relay that isn't listening yet.
func NewRelay(c RelayConfig) *Relay {
	r := &Relay{hosts: c.Hosts, public: newPublicOnly(nil)}
	r.lookup = func(ctx context.Context, host string) ([]netip.Addr, error) {
		return net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	}
	r.connect = func(ctx context.Context, addr netip.AddrPort) (net.Conn, error) {
		d := &net.Dialer{Control: r.public.control}
		return d.DialContext(ctx, "tcp", addr.String())
	}
	return r
}

// Start ends the relay that runs, if any, and starts one on a free port with a new password.
func (r *Relay) Start() (port int, password string, err error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stop()
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return 0, "", err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, "", err
	}
	r.running = newRelaySession(r, ln, hex.EncodeToString(secret))
	return ln.Addr().(*net.TCPAddr).Port, r.running.password, nil
}

// Stop closes the listener and every connection, open tunnels included. It does nothing when none runs.
func (r *Relay) Stop() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.stop()
}

// stop is Stop with r.mu held.
func (r *Relay) stop() {
	if r.running != nil {
		r.running.close()
		r.running = nil
	}
}

// dial connects to host on port, or to the server that stands in for it; ErrBlocked when the address is refused.
// Every call looks the name up again.
func (r *Relay) dial(ctx context.Context, host string, port uint16) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, relayConnectTimeout)
	defer cancel()
	name := strings.ToLower(strings.TrimSuffix(host, "."))
	if server, ok := r.hosts[name]; ok {
		return (&net.Dialer{}).DialContext(ctx, "tcp", server)
	}
	if localName(host) {
		return nil, ErrBlocked
	}
	var found []netip.Addr
	if ip, err := netip.ParseAddr(name); err == nil {
		found = []netip.Addr{ip}
	} else if found, err = r.lookup(ctx, host); err != nil {
		return nil, err
	}
	var addrs []netip.Addr
	for _, a := range found {
		if !r.public.blocked(a) {
			addrs = append(addrs, a.Unmap())
		}
	}
	err := ErrBlocked
	for i, a := range addrs {
		var conn net.Conn
		if conn, err = r.connectWithin(ctx, netip.AddrPortFrom(a, port), len(addrs)-i); err == nil {
			return conn, nil
		}
	}
	return nil, err
}

// connectWithin gives addr its share of the time left, so an address that never answers leaves some for the others.
func (r *Relay) connectWithin(ctx context.Context, addr netip.AddrPort, left int) (net.Conn, error) {
	deadline, _ := ctx.Deadline()
	ctx, cancel := context.WithTimeout(ctx, time.Until(deadline)/time.Duration(left))
	defer cancel()
	return r.connect(ctx, addr)
}

// relaySession is one run of the relay, from Start to Stop.
type relaySession struct {
	relay    *Relay
	password string
	ln       net.Listener
	srv      *http.Server
	proxy    *httputil.ReverseProxy
	cancel   context.CancelFunc // ends the connects under way
	served   chan struct{}      // closed when the accept loop has ended

	mu     sync.Mutex
	closed bool
	conns  map[net.Conn]struct{} // connections to sites, and the browser's side of tunnels; srv closes its other ones
}

func newRelaySession(r *Relay, ln net.Listener, password string) *relaySession {
	ctx, cancel := context.WithCancel(context.Background())
	s := &relaySession{relay: r, password: password, ln: ln, cancel: cancel, served: make(chan struct{}),
		conns: map[net.Conn]struct{}{}}
	quiet := log.New(io.Discard, "", 0) // net/http's messages can hold addresses
	s.proxy = &httputil.ReverseProxy{
		Rewrite: rewriteForSite,
		Transport: &http.Transport{
			Proxy:               nil, // another proxy would dial for us and skip the address rule
			DialContext:         s.dialSite,
			DisableCompression:  true, // the answer goes on as the site compressed it
			MaxIdleConnsPerHost: 6,    // as many as Chromium opens to one site
			IdleConnTimeout:     30 * time.Second,
		},
		FlushInterval: -1,
		ErrorLog:      quiet,
		ModifyResponse: func(resp *http.Response) error {
			if resp.StatusCode == http.StatusSwitchingProtocols {
				return errors.New("no upgrade was asked for")
			}
			return nil
		},
		// No answer at all, so nothing of the relay's can look like the site's page.
		ErrorHandler: func(http.ResponseWriter, *http.Request, error) { panic(http.ErrAbortHandler) },
	}
	s.srv = &http.Server{
		Handler:           s,
		ReadHeaderTimeout: relayHeaderTimeout,
		ErrorLog:          quiet,
		BaseContext:       func(net.Listener) context.Context { return ctx },
		// Otherwise net/http answers "OPTIONS *" itself, without the password.
		DisableGeneralOptionsHandler: true,
	}
	go func() {
		defer close(s.served)
		_ = s.srv.Serve(ln)
	}()
	return s
}

// close returns when the port no longer accepts and every connection is closed.
func (s *relaySession) close() {
	s.cancel()
	_ = s.ln.Close()
	<-s.served // from here on srv knows every connection it accepted
	_ = s.srv.Close()
	s.mu.Lock()
	defer s.mu.Unlock()
	s.closed = true
	for c := range s.conns {
		_ = c.Close()
	}
	clear(s.conns)
}

// track adds c to the connections close ends. After close it ends c at once and reports false.
func (s *relaySession) track(c net.Conn) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		_ = c.Close()
		return false
	}
	s.conns[c] = struct{}{}
	return true
}

// release closes c and forgets it.
func (s *relaySession) release(c net.Conn) error {
	s.mu.Lock()
	delete(s.conns, c)
	s.mu.Unlock()
	return c.Close()
}

func (s *relaySession) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch {
	case !s.authorized(r):
		w.Header().Set("Proxy-Authenticate", `Basic realm="OpenVatra"`)
		w.WriteHeader(http.StatusProxyAuthRequired)
	case r.Method == http.MethodConnect:
		s.tunnel(w, r)
	case r.URL.Scheme == "http" && r.URL.Host != "":
		w.Header()["Content-Type"] = nil // a page without a type is passed on without one, not with a guessed one
		s.proxy.ServeHTTP(w, r)
	default:
		w.WriteHeader(http.StatusBadRequest)
	}
}

// authorized reports whether r carries the password, with any user name.
func (s *relaySession) authorized(r *http.Request) bool {
	// net/http parses Basic credentials only from Authorization.
	as := http.Request{Header: http.Header{"Authorization": r.Header["Proxy-Authorization"]}}
	_, password, ok := as.BasicAuth()
	return ok && subtle.ConstantTimeCompare([]byte(password), []byte(s.password)) == 1
}

// rewriteForSite undoes what ReverseProxy changes beyond dropping the hop-by-hop headers, Proxy-Authorization
// among them.
func rewriteForSite(pr *httputil.ProxyRequest) {
	pr.Out.URL.RawQuery = pr.In.URL.RawQuery
	for _, name := range []string{"Forwarded", "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto"} {
		if v, ok := pr.In.Header[name]; ok {
			pr.Out.Header[name] = v
		}
	}
	// It keeps an upgrade; WebSockets come through CONNECT.
	pr.Out.Header.Del("Connection")
	pr.Out.Header.Del("Upgrade")
}

// siteConn is a connection to a site that http.Transport holds; closing it also forgets it.
type siteConn struct {
	net.Conn
	release func() error
}

func (c siteConn) Close() error { return c.release() }

// dialSite is the DialContext of http:// requests.
func (s *relaySession) dialSite(ctx context.Context, _, addr string) (net.Conn, error) {
	host, port, ok := splitTarget(addr)
	if !ok {
		return nil, ErrBlocked
	}
	conn, err := s.relay.dial(ctx, host, port)
	if err != nil {
		return nil, err
	}
	if !s.track(conn) {
		return nil, net.ErrClosed
	}
	return siteConn{Conn: conn, release: func() error { return s.release(conn) }}, nil
}

// tunnel answers a CONNECT: it connects to the site first, then copies both ways until both sides have ended.
func (s *relaySession) tunnel(w http.ResponseWriter, r *http.Request) {
	host, port, ok := splitTarget(r.RequestURI)
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	site, err := s.relay.dial(r.Context(), host, port)
	if err != nil {
		status := http.StatusBadGateway
		if errors.Is(err, ErrBlocked) {
			status = http.StatusForbidden
		}
		w.WriteHeader(status)
		return
	}
	if !s.track(site) {
		panic(http.ErrAbortHandler) // a plain return would answer 200
	}
	defer s.release(site)
	browser, buffered, err := http.NewResponseController(w).Hijack()
	if err != nil {
		panic(http.ErrAbortHandler)
	}
	if !s.track(browser) {
		return
	}
	defer s.release(browser)
	if _, err := io.WriteString(browser, "HTTP/1.1 200 Connection established\r\n\r\n"); err != nil {
		return
	}
	var up sync.WaitGroup
	up.Go(func() {
		if sendBuffered(site, buffered.Reader) != nil {
			_ = site.Close()
			_ = browser.Close()
			return
		}
		copyHalf(site, browser)
	})
	copyHalf(browser, site)
	up.Wait()
}

// sendBuffered sends what the server had already read past the request.
func sendBuffered(dst io.Writer, r *bufio.Reader) error {
	_, err := io.CopyN(dst, r, int64(r.Buffered()))
	return err
}

// copyHalf copies src to dst until src ends, then ends dst's write half; the other direction goes on. A broken
// connection ends both.
func copyHalf(dst, src net.Conn) {
	_, err := io.Copy(dst, src)
	if half, ok := dst.(interface{ CloseWrite() error }); ok && err == nil {
		_ = half.CloseWrite()
		return
	}
	_ = dst.Close()
	_ = src.Close()
}

// splitTarget splits host:port; the port must be 1 to 65535.
func splitTarget(target string) (host string, port uint16, ok bool) {
	host, p, err := net.SplitHostPort(target)
	if err != nil {
		return "", 0, false
	}
	n, err := strconv.ParseUint(p, 10, 16)
	return host, uint16(n), err == nil && n != 0
}
