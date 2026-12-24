package web

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// testRelay is a started Relay that looks names up in answers and never on the network.
type testRelay struct {
	*Relay
	port     int
	password string

	mu      sync.Mutex
	answers map[string][][]string // name -> the addresses of its first lookup, its second, …
	lookups []string
}

// startRelay starts a relay that sends each name in sites to its server. The other names need answers.
func startRelay(t *testing.T, sites map[string]*httptest.Server, answers map[string][][]string) *testRelay {
	t.Helper()
	hosts := map[string]string{}
	for name, srv := range sites {
		hosts[name] = srv.Listener.Addr().String()
	}
	r := &testRelay{Relay: NewRelay(RelayConfig{Hosts: hosts}), answers: answers}
	r.public = newPublicOnly(interfaces(t))
	r.lookup = func(_ context.Context, host string) ([]netip.Addr, error) {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.lookups = append(r.lookups, host)
		left := r.answers[host]
		if len(left) == 0 {
			return nil, errors.New("no such host")
		}
		r.answers[host] = left[1:]
		var out []netip.Addr
		for _, a := range left[0] {
			out = append(out, netip.MustParseAddr(a))
		}
		return out, nil
	}
	r.start(t)
	t.Cleanup(r.Stop)
	return r
}

func (r *testRelay) start(t *testing.T) {
	t.Helper()
	var err error
	if r.port, r.password, err = r.Start(); err != nil {
		t.Fatal(err)
	}
}

// connectTo replaces the connect step: every address leads to srv. It returns the addresses asked for.
func (r *testRelay) connectTo(srv *httptest.Server) func() []netip.AddrPort {
	var mu sync.Mutex
	var asked []netip.AddrPort
	r.connect = func(ctx context.Context, addr netip.AddrPort) (net.Conn, error) {
		mu.Lock()
		asked = append(asked, addr)
		mu.Unlock()
		return (&net.Dialer{}).DialContext(ctx, "tcp", srv.Listener.Addr().String())
	}
	return func() []netip.AddrPort {
		mu.Lock()
		defer mu.Unlock()
		return asked
	}
}

func (r *testRelay) address() string { return fmt.Sprintf("127.0.0.1:%d", r.port) }

// client goes through the relay with password; site's certificate is trusted when it has one.
func (r *testRelay) client(t *testing.T, password string, site *httptest.Server) *http.Client {
	t.Helper()
	tr := &http.Transport{
		Proxy:              http.ProxyURL(&url.URL{Scheme: "http", Host: r.address(), User: url.UserPassword("any", password)}),
		DisableCompression: true,
	}
	if site != nil && site.TLS != nil {
		tr.TLSClientConfig = site.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	}
	t.Cleanup(tr.CloseIdleConnections)
	return &http.Client{Transport: tr, Timeout: 10 * time.Second}
}

func basic(password string) string {
	return "Proxy-Authorization: Basic " + base64.StdEncoding.EncodeToString([]byte("any:"+password)) + "\r\n"
}

// send writes raw to the relay on a connection of its own, which fails the test's reads after 10 s.
func (r *testRelay) send(t *testing.T, raw string) *net.TCPConn {
	t.Helper()
	c, err := net.Dial("tcp", r.address())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { c.Close() })
	_ = c.SetDeadline(time.Now().Add(10 * time.Second))
	if _, err := io.WriteString(c, raw); err != nil {
		t.Fatal(err)
	}
	return c.(*net.TCPConn)
}

// openTunnel sends a CONNECT for target, followed at once by early, and returns the answer's status and what
// follows it.
func (r *testRelay) openTunnel(t *testing.T, target, early string) (int, *net.TCPConn, *bufio.Reader) {
	t.Helper()
	c := r.send(t, "CONNECT "+target+" HTTP/1.1\r\nHost: "+target+"\r\n"+basic(r.password)+"\r\n"+early)
	br := bufio.NewReader(c)
	resp, err := http.ReadResponse(br, &http.Request{Method: http.MethodConnect})
	if err != nil {
		t.Fatalf("CONNECT %s: %v", target, err)
	}
	return resp.StatusCode, c, br
}

// wantRefused checks that host is refused by http:// (closed without an answer) and by CONNECT (403).
func (r *testRelay) wantRefused(t *testing.T, target string) {
	t.Helper()
	r.wantNoAnswer(t, target)
	if code, _, _ := r.openTunnel(t, target, ""); code != http.StatusForbidden {
		t.Errorf("CONNECT %s = %d, want 403", target, code)
	}
}

// wantNoAnswer checks that an http:// request for target ends without one byte.
func (r *testRelay) wantNoAnswer(t *testing.T, target string) {
	t.Helper()
	c := r.send(t, "GET http://"+target+"/ HTTP/1.1\r\nHost: "+target+"\r\n"+basic(r.password)+"\r\n")
	got, err := io.ReadAll(c)
	var timeout net.Error
	if len(got) != 0 || (errors.As(err, &timeout) && timeout.Timeout()) {
		t.Errorf("GET http://%s/ answered %q, %v; want the connection closed without an answer", target, got, err)
	}
}

func body(t *testing.T, resp *http.Response) string {
	t.Helper()
	defer resp.Body.Close()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestRelayPassesPagesOn(t *testing.T) {
	var got atomic.Pointer[http.Request]
	page := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent, _ := io.ReadAll(r.Body)
		got.Store(r)
		w.Header()["Content-Type"] = nil
		fmt.Fprintf(w, "<p>%s %s %s</p>", r.Method, r.RequestURI, sent)
	})
	plain, secure := httptest.NewServer(page), httptest.NewTLSServer(page)
	t.Cleanup(plain.Close)
	t.Cleanup(secure.Close)
	r := startRelay(t, map[string]*httptest.Server{"plain.test": plain, "example.com": secure}, nil)

	for _, u := range []string{"http://plain.test/a%2Fb?q=1;2&x=%zz", "https://example.com/a%2Fb?q=1;2&x=%zz"} {
		t.Run(u, func(t *testing.T) {
			req, _ := http.NewRequest(http.MethodPost, u, strings.NewReader("form"))
			req.Header.Set("X-Forwarded-For", "page")
			resp, err := r.client(t, r.password, secure).Do(req)
			if err != nil {
				t.Fatal(err)
			}
			if b := body(t, resp); resp.StatusCode != http.StatusOK || b != "<p>POST /a%2Fb?q=1;2&x=%zz form</p>" {
				t.Errorf("answer = %d %q", resp.StatusCode, b)
			}
			if ct, ok := resp.Header["Content-Type"]; ok {
				t.Errorf("Content-Type = %q, want none, as the site sent none", ct)
			}
			at := got.Load()
			if at.Host != req.URL.Host || at.Header.Get("X-Forwarded-For") != "page" {
				t.Errorf("the site got host %q and headers %v", at.Host, at.Header)
			}
			for name := range at.Header {
				if strings.HasPrefix(name, "Proxy-") {
					t.Errorf("the site got %s", name)
				}
			}
		})
	}
}

func TestRelayNeedsThePassword(t *testing.T) {
	srv, hits := serve(t, func(http.ResponseWriter, *http.Request) {})
	r := startRelay(t, map[string]*httptest.Server{"site.test": srv}, nil)
	for name, header := range map[string]string{"none": "", "wrong": basic(strings.Repeat("0", 64)), "empty": basic("")} {
		for _, line := range []string{"GET http://site.test/", "CONNECT site.test:443", "GET /", "OPTIONS *"} {
			t.Run(name+" "+line, func(t *testing.T) {
				c := r.send(t, line+" HTTP/1.1\r\nHost: site.test\r\n"+header+"\r\n")
				resp, err := http.ReadResponse(bufio.NewReader(c), nil)
				if err != nil {
					t.Fatal(err)
				}
				if resp.StatusCode != http.StatusProxyAuthRequired ||
					resp.Header.Get("Proxy-Authenticate") != `Basic realm="OpenVatra"` || body(t, resp) != "" {
					t.Errorf("answer = %d %v", resp.StatusCode, resp.Header)
				}
			})
		}
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("the site got %d requests", n)
	}
}

func TestRelayAnswers400ToWhatItDoesNotRelay(t *testing.T) {
	r := startRelay(t, nil, nil)
	for _, line := range []string{"GET /", "GET https://site.test/", "GET ftp://site.test/", "CONNECT site.test",
		"CONNECT site.test:0", "CONNECT site.test:65536"} {
		t.Run(line, func(t *testing.T) {
			c := r.send(t, line+" HTTP/1.1\r\nHost: site.test\r\n"+basic(r.password)+"\r\n")
			resp, err := http.ReadResponse(bufio.NewReader(c), nil)
			if err != nil || resp.StatusCode != http.StatusBadRequest {
				t.Errorf("answer = %v, %v; want 400", resp, err)
			}
		})
	}
}

func TestRelayRefusesLocalAddresses(t *testing.T) {
	srv, hits := serve(t, func(http.ResponseWriter, *http.Request) {})
	r := startRelay(t, nil, nil)
	for _, host := range []string{"127.0.0.1", "localhost", "x.localhost", "[::1]", "0.0.0.0", "[::ffff:127.0.0.1]",
		"router", "printer.local"} {
		t.Run(host, func(t *testing.T) { r.wantRefused(t, host+":"+port(t, srv)) })
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("the local server got %d requests", n)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.lookups) != 0 {
		t.Errorf("looked up %v, want nothing", r.lookups)
	}
}

func TestRelayRefusesNamesOfLocalAddresses(t *testing.T) {
	srv, hits := serve(t, func(http.ResponseWriter, *http.Request) {})
	r := startRelay(t, nil, map[string][][]string{
		"loopback.test": {{"127.0.0.1"}, {"127.0.0.1"}},
		"private.test":  {{"10.0.0.1"}, {"10.0.0.1"}},
		"six.test":      {{"::1"}, {"::1"}},
	})
	for _, host := range []string{"loopback.test", "private.test", "six.test"} {
		t.Run(host, func(t *testing.T) { r.wantRefused(t, host+":"+port(t, srv)) })
	}
	// The address is checked once more as it is dialled.
	if _, err := r.connect(context.Background(), netip.MustParseAddrPort(srv.Listener.Addr().String())); !errors.Is(err, ErrBlocked) {
		t.Errorf("connect to a local address: %v, want ErrBlocked", err)
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("the local server got %d requests", n)
	}
}

func TestRelayLooksANameUpForEveryConnection(t *testing.T) {
	srv, hits := serve(t, func(w http.ResponseWriter, _ *http.Request) { w.Header().Set("Connection", "close") })
	r := startRelay(t, nil, map[string][][]string{
		"page.test":   {{"1.1.1.1"}, {"127.0.0.1"}},
		"tunnel.test": {{"1.1.1.1"}, {"127.0.0.1"}},
	})
	asked := r.connectTo(srv)

	resp, err := r.client(t, r.password, nil).Get("http://page.test/")
	if err != nil || body(t, resp) != "" || resp.StatusCode != http.StatusOK {
		t.Fatalf("first request: %v, %v", resp, err)
	}
	r.wantNoAnswer(t, "page.test")

	if code, _, _ := r.openTunnel(t, "tunnel.test:443", ""); code != http.StatusOK {
		t.Fatalf("first CONNECT = %d", code)
	}
	if code, _, _ := r.openTunnel(t, "tunnel.test:443", ""); code != http.StatusForbidden {
		t.Errorf("second CONNECT = %d, want 403", code)
	}
	if n, addrs := hits.Load(), asked(); n != 1 || len(addrs) != 2 {
		t.Errorf("the site got %d requests over connections to %v; want 1 and two connections", n, addrs)
	}
}

func TestRelaySkipsBlockedAddresses(t *testing.T) {
	srv, _ := serve(t, func(w http.ResponseWriter, _ *http.Request) { fmt.Fprint(w, "public") })
	r := startRelay(t, nil, map[string][][]string{"both.test": {{"10.0.0.1", "::ffff:1.1.1.1"}}})
	asked := r.connectTo(srv)
	resp, err := r.client(t, r.password, nil).Get("http://both.test:8080/")
	if err != nil {
		t.Fatal(err)
	}
	if b := body(t, resp); b != "public" {
		t.Errorf("body = %q", b)
	}
	if got := asked(); len(got) != 1 || got[0] != netip.MustParseAddrPort("1.1.1.1:8080") {
		t.Errorf("connected to %v, want 1.1.1.1:8080 only", got)
	}
}

func TestRelayPassesRedirectsOn(t *testing.T) {
	local, hits := serve(t, func(http.ResponseWriter, *http.Request) {})
	target := "http://127.0.0.1:" + port(t, local) + "/"
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, target, http.StatusFound) })
	r := startRelay(t, map[string]*httptest.Server{"site.test": srv}, nil)

	client := r.client(t, r.password, nil)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := client.Get("http://site.test/")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusFound || resp.Header.Get("Location") != target {
		t.Errorf("answer = %d to %q, want 302 to %q", resp.StatusCode, resp.Header.Get("Location"), target)
	}

	client.CheckRedirect = nil
	if resp, err := client.Get("http://site.test/"); err == nil {
		resp.Body.Close()
		t.Errorf("following the redirect gave %d, want an error", resp.StatusCode)
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("the local server got %d requests", n)
	}
}

func TestRelayFailures(t *testing.T) {
	gone := httptest.NewServer(nil)
	gone.Close()
	r := startRelay(t, map[string]*httptest.Server{"gone.test": gone}, nil)
	r.wantRefused(t, "127.0.0.1:80") // no status line, and 403
	for _, target := range []string{"gone.test:443", "unknown.test:443"} {
		r.wantNoAnswer(t, target)
		if code, _, _ := r.openTunnel(t, target, ""); code != http.StatusBadGateway {
			t.Errorf("CONNECT %s = %d, want 502", target, code)
		}
	}
}

func TestRelayStreamsTheAnswer(t *testing.T) {
	next := make(chan struct{})
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "one")
		w.(http.Flusher).Flush()
		select {
		case <-next:
			fmt.Fprint(w, "two")
		case <-r.Context().Done():
		}
	})
	r := startRelay(t, map[string]*httptest.Server{"site.test": srv}, nil)
	resp, err := r.client(t, r.password, nil).Get("http://site.test/")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	first := make([]byte, 3)
	if _, err := io.ReadFull(resp.Body, first); err != nil || string(first) != "one" {
		t.Fatalf("first part = %q, %v", first, err)
	}
	close(next)
	if b := body(t, resp); b != "two" {
		t.Errorf("second part = %q", b)
	}
}

func TestRelayKeepsCompression(t *testing.T) {
	var packed bytes.Buffer
	zw := gzip.NewWriter(&packed)
	fmt.Fprint(zw, "<p>small</p>")
	zw.Close()
	var accepts atomic.Value
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) {
		accepts.Store(r.Header.Get("Accept-Encoding"))
		w.Header().Set("Content-Encoding", "gzip")
		_, _ = w.Write(packed.Bytes())
	})
	r := startRelay(t, map[string]*httptest.Server{"site.test": srv}, nil)
	for _, accept := range []string{"gzip, br", ""} {
		req, _ := http.NewRequest(http.MethodGet, "http://site.test/", nil)
		if accept != "" {
			req.Header.Set("Accept-Encoding", accept)
		}
		resp, err := r.client(t, r.password, nil).Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if b := body(t, resp); b != packed.String() || resp.Header.Get("Content-Encoding") != "gzip" {
			t.Errorf("Accept-Encoding %q: answer %q with headers %v", accept, b, resp.Header)
		}
		if got := accepts.Load(); got != accept {
			t.Errorf("the site got Accept-Encoding %q, want %q", got, accept)
		}
	}
}

func TestRelayTunnelEndsEachSideOnItsOwn(t *testing.T) {
	// A server that answers only once the client's side has ended.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		all, _ := io.ReadAll(c)
		fmt.Fprintf(c, "got %s", all)
	}()
	r := startRelay(t, nil, map[string][][]string{"site.test": {{"1.1.1.1"}}})
	r.connect = func(ctx context.Context, _ netip.AddrPort) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", ln.Addr().String())
	}
	code, c, br := r.openTunnel(t, "site.test:9999", "early ")
	if code != http.StatusOK {
		t.Fatalf("CONNECT = %d", code)
	}
	fmt.Fprint(c, "late")
	_ = c.CloseWrite()
	if got, err := io.ReadAll(br); err != nil || string(got) != "got early late" {
		t.Errorf("the tunnel gave %q, %v", got, err)
	}
}

func TestRelayStartAndStop(t *testing.T) {
	srv, _ := serve(t, func(http.ResponseWriter, *http.Request) {})
	r := startRelay(t, map[string]*httptest.Server{"site.test": srv}, nil)
	wantClosed := func(address string) {
		t.Helper()
		if c, err := net.DialTimeout("tcp", address, 5*time.Second); err == nil {
			c.Close()
			t.Errorf("%s still accepts", address)
		}
	}
	status := func(password string) int {
		t.Helper()
		resp, err := r.client(t, password, nil).Get("http://site.test/")
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}

	first, oldPassword := r.address(), r.password
	r.start(t)
	wantClosed(first)
	if code := status(oldPassword); code != http.StatusProxyAuthRequired {
		t.Errorf("with the first password: %d, want 407", code)
	}
	if code := status(r.password); code != http.StatusOK {
		t.Errorf("with the new password: %d, want 200", code)
	}

	code, _, br := r.openTunnel(t, "site.test:443", "")
	if code != http.StatusOK {
		t.Fatalf("CONNECT = %d", code)
	}
	r.Stop()
	wantClosed(r.address())
	_, err := br.ReadByte()
	var netErr net.Error
	if err == nil || (errors.As(err, &netErr) && netErr.Timeout()) {
		t.Errorf("the open tunnel after Stop: %v, want it ended", err)
	}
	r.Stop()
}

func TestRelayClosesAConnectionMadeAfterStop(t *testing.T) {
	srv, _ := serve(t, func(http.ResponseWriter, *http.Request) {})
	r := startRelay(t, nil, map[string][][]string{"site.test": {{"1.1.1.1"}}})
	connecting, stopped := make(chan struct{}), make(chan struct{})
	made := make(chan net.Conn, 1)
	r.connect = func(context.Context, netip.AddrPort) (net.Conn, error) {
		close(connecting)
		<-stopped
		c, err := net.Dial("tcp", srv.Listener.Addr().String())
		made <- c
		return c, err
	}
	r.send(t, "CONNECT site.test:443 HTTP/1.1\r\nHost: site.test\r\n"+basic(r.password)+"\r\n")
	<-connecting
	r.Stop()
	close(stopped)
	c := <-made
	_ = c.SetReadDeadline(time.Now().Add(10 * time.Second))
	if _, err := c.Read(make([]byte, 1)); !errors.Is(err, net.ErrClosed) {
		t.Errorf("read on the late connection: %v, want it closed", err)
	}
}
