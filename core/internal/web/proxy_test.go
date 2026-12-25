package web

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"os/exec"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// testNet is an address nothing answers at, so a request that skips a proxy ends at its deadline.
const testNet = "http://192.0.2.1"

// names is what a lookup finds in these tests; any other name isn't found.
var names = map[string][]string{
	"news.example":   {"93.184.216.34"},
	"inner.example":  {"10.0.0.5"},
	"both.example":   {"93.184.216.34", "10.0.0.5"},
	"mapped.example": {"::ffff:127.0.0.1"},
	"0127.0.0.1":     {"87.0.0.1"},
}

func lookupNames(_ context.Context, host string) ([]netip.Addr, error) {
	found, ok := names[host]
	if !ok {
		return nil, errNotFound
	}
	var addrs []netip.Addr
	for _, a := range found {
		addrs = append(addrs, netip.MustParseAddr(a))
	}
	return addrs, nil
}

var errNotFound = errors.New("no such host")

// fakeProxy is a proxy that answers every request itself and writes down each one's method and address.
type fakeProxy struct {
	*httptest.Server
	mu   sync.Mutex
	seen []string
}

func newFakeProxy(t *testing.T, h http.HandlerFunc) *fakeProxy {
	t.Helper()
	p := &fakeProxy{}
	p.Server, _ = serve(t, func(w http.ResponseWriter, r *http.Request) {
		p.mu.Lock()
		p.seen = append(p.seen, r.Method+" "+r.RequestURI)
		p.mu.Unlock()
		h(w, r)
	})
	return p
}

func (p *fakeProxy) requests() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.seen)
}

func htmlPage(w http.ResponseWriter, _ *http.Request) {
	w.Header().Set("Content-Type", "text/html")
	fmt.Fprint(w, "<p>through the proxy</p>")
}

func status(code int) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }
}

func mustURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, err := url.Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

// proxiedFetcher is a fetcher with the port rule on that goes through the proxy at proxyURL and looks up names.
func proxiedFetcher(t *testing.T, proxyURL string) *Fetcher {
	t.Helper()
	f := NewFetcher(FetchConfig{UserAgent: "OpenVatra/test", Timeout: 2 * time.Second, Proxy: mustURL(t, proxyURL)})
	f.lookup = lookupNames
	t.Cleanup(f.Close)
	return f
}

// withEnvironmentProxy runs do in a process whose environment names a proxy, and fails when that proxy is asked. It
// takes a process of its own because net/http reads those variables only once.
func withEnvironmentProxy(t *testing.T, do func()) {
	t.Helper()
	const child = "OPENVATRA_TEST_PROXY_CHILD"
	if os.Getenv(child) != "" {
		req := httptest.NewRequest(http.MethodGet, testNet, nil)
		if u, err := http.ProxyFromEnvironment(req); u == nil || err != nil {
			t.Fatalf("the environment names no proxy: %v, %v", u, err)
		}
		do()
		return
	}
	srv, hits := serve(t, htmlPage)
	t.Setenv("HTTP_PROXY", srv.URL)
	t.Setenv("HTTPS_PROXY", srv.URL)
	t.Setenv("NO_PROXY", "")
	t.Setenv(child, "1")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command(exe, "-test.run=^"+t.Name()+"$").CombinedOutput(); err != nil {
		t.Errorf("%v\n%s", err, out)
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("the environment's proxy was asked %d times", n)
	}
}

func TestProxyFetch(t *testing.T) {
	p := newFakeProxy(t, htmlPage)
	page, err := proxiedFetcher(t, p.URL).Fetch(context.Background(), "http://news.example/a")
	if err != nil || page.Text != "through the proxy" {
		t.Errorf("Fetch = %+v, %v", page, err)
	}
	if got := p.requests(); !slices.Equal(got, []string{"GET http://news.example/a"}) {
		t.Errorf("the proxy saw %q", got)
	}
}

func TestProxyFetchGuard(t *testing.T) {
	p := newFakeProxy(t, htmlPage)
	f := proxiedFetcher(t, p.URL)
	cases := []struct {
		name, url string
		want      error
	}{
		{"loopback", "http://127.0.0.1/", ErrBlocked},
		{"IPv6 loopback", "http://[::1]/", ErrBlocked},
		{"private address", "http://192.168.1.1/", ErrBlocked},
		{"local device", "http://printer.local/", ErrBlocked},
		{"localhost", "http://localhost/", ErrBlocked},
		{"name at a private address", "http://inner.example/", ErrBlocked},
		{"name at a public and a private address", "http://both.example/", ErrBlocked},
		{"name at a mapped loopback address", "http://mapped.example/", ErrBlocked},
		{"name that isn't found", "http://missing.example/", errNotFound},
		{"address a proxy may read as loopback", "http://0127.0.0.1/", ErrBlocked},
		{"port", "http://news.example:8080/", ErrBlocked},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, err := f.Fetch(context.Background(), c.url); !errors.Is(err, c.want) {
				t.Errorf("err = %v, want %v", err, c.want)
			}
		})
	}
	if got := p.requests(); len(got) != 0 {
		t.Errorf("the proxy saw %q", got)
	}
}

func TestProxyFetchRedirect(t *testing.T) {
	p := newFakeProxy(t, func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://inner.example/", http.StatusFound)
	})
	if _, err := proxiedFetcher(t, p.URL).Fetch(context.Background(), "http://news.example/"); !errors.Is(err, ErrBlocked) {
		t.Errorf("err = %v, want ErrBlocked", err)
	}
	if got := p.requests(); len(got) != 1 {
		t.Errorf("the proxy saw %q, want one request", got)
	}
}

func TestProxyFetchFails(t *testing.T) {
	ctx := context.Background()

	t.Run("refused CONNECT", func(t *testing.T) {
		p := newFakeProxy(t, status(http.StatusForbidden))
		if _, err := proxiedFetcher(t, p.URL).Fetch(ctx, "https://news.example/a"); !errors.Is(err, ErrProxy) {
			t.Errorf("err = %v, want ErrProxy", err)
		}
		if got := p.requests(); !slices.Equal(got, []string{"CONNECT news.example:443"}) {
			t.Errorf("the proxy saw %q", got)
		}
	})

	t.Run("407 to an http page", func(t *testing.T) {
		p := newFakeProxy(t, status(http.StatusProxyAuthRequired))
		if _, err := proxiedFetcher(t, p.URL).Fetch(ctx, "http://news.example/a"); !errors.Is(err, ErrProxy) {
			t.Errorf("err = %v, want ErrProxy", err)
		}
	})

	t.Run("closed port", func(t *testing.T) {
		if _, err := proxiedFetcher(t, closedServer(t)).Fetch(ctx, "http://news.example/a"); !errors.Is(err, ErrProxy) {
			t.Errorf("err = %v, want ErrProxy", err)
		}
	})
}

func TestProxyLookupEndsWithTheRequest(t *testing.T) {
	p := newFakeProxy(t, htmlPage)
	f := NewFetcher(FetchConfig{Timeout: 100 * time.Millisecond, Proxy: mustURL(t, p.URL)})
	f.lookup = func(ctx context.Context, _ string) ([]netip.Addr, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	}
	start := time.Now()
	_, err := f.Fetch(context.Background(), "http://news.example/")
	if took := time.Since(start); !errors.Is(err, context.DeadlineExceeded) || took > time.Second {
		t.Errorf("err = %v after %v, want the deadline's after 100 ms", err, took)
	}

	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := f.Fetch(cancelled, "http://news.example/"); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: err = %v", err)
	}
	if got := p.requests(); len(got) != 0 {
		t.Errorf("the proxy saw %q", got)
	}
}

func TestFetchIgnoresTheEnvironmentsProxy(t *testing.T) {
	withEnvironmentProxy(t, func() {
		f := NewFetcher(FetchConfig{Timeout: 300 * time.Millisecond})
		for _, u := range []string{testNet + "/", "https://192.0.2.1/"} {
			// ErrBlocked would be the guard refusing to dial the proxy on this PC.
			if _, err := f.Fetch(context.Background(), u); err == nil || errors.Is(err, ErrBlocked) {
				t.Errorf("%s: err = %v, want that nothing answers", u, err)
			}
		}
	})
}

func TestProxySearch(t *testing.T) {
	brave := func(base, proxyURL string) error {
		client := NewClient(mustURL(t, proxyURL))
		t.Cleanup(client.CloseIdleConnections)
		_, err := NewBrave(KeyedConfig{BaseURL: base, Key: testKey, Client: client}).
			Search(context.Background(), testQuery, MaxResults)
		return err
	}

	t.Run("goes through the proxy", func(t *testing.T) {
		var last atomic.Pointer[http.Request]
		p := newFakeProxy(t, func(w http.ResponseWriter, r *http.Request) {
			last.Store(r)
			fmt.Fprint(w, `{"web":{"results":[]}}`)
		})
		if err := brave("http://api.example", p.URL); err != nil {
			t.Fatal(err)
		}
		r := last.Load()
		if r == nil || r.URL.Host != "api.example" || r.URL.Query().Get("q") != testQuery ||
			r.Header.Get("X-Subscription-Token") != testKey {
			t.Errorf("the proxy saw %q, want the search with its key in the header", p.requests())
		}
	})

	failures := []struct{ name, base, proxy string }{
		{"closed port", "http://api.example", closedServer(t)},
		{"407", "http://api.example", newFakeProxy(t, status(http.StatusProxyAuthRequired)).URL},
		{"refused CONNECT", "https://api.example", newFakeProxy(t, status(http.StatusForbidden)).URL},
	}
	for _, c := range failures {
		t.Run(c.name, func(t *testing.T) {
			err := brave(c.base, c.proxy)
			if !errors.Is(err, ErrProxy) {
				t.Fatalf("err = %v, want ErrProxy", err)
			}
			if text := err.Error(); strings.Contains(text, "secret-query") || strings.Contains(text, testKey) {
				t.Errorf("the error holds the query or the key: %s", text)
			}
		})
	}
}

func TestSearchIgnoresTheEnvironmentsProxy(t *testing.T) {
	withEnvironmentProxy(t, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
		defer cancel()
		if _, err := NewBrave(KeyedConfig{BaseURL: testNet, Key: testKey}).Search(ctx, testQuery, 1); err == nil {
			t.Error("the search was answered")
		}
	})
}

func TestLocal(t *testing.T) {
	for host, want := range map[string]bool{
		"localhost": true, "nas": true, "127.0.0.1": true, "192.168.1.5": true, "searx.local": true,
		"93.184.216.34": false,
	} {
		t.Run(host, func(t *testing.T) {
			if got := Local(context.Background(), host); got != want {
				t.Errorf("Local = %v, want %v", got, want)
			}
		})
	}
	for host, want := range map[string]bool{"inner.example": true, "news.example": false, "missing.example": false} {
		t.Run(host, func(t *testing.T) {
			if got := local(context.Background(), lookupNames, host); got != want {
				t.Errorf("local = %v, want %v", got, want)
			}
		})
	}
}
