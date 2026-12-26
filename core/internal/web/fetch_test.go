package web

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// newTestFetcher returns a fetcher whose port rule is off, so httptest's random port reaches the dial guard;
// allow lists the hosts exempt from the guard.
func newTestFetcher(timeout time.Duration, allow ...string) *Fetcher {
	f := NewFetcher(FetchConfig{
		UserAgent: "OpenVatra/test",
		Timeout:   timeout,
		Allow: func(host string) bool {
			for _, a := range allow {
				if host == a {
					return true
				}
			}
			return false
		},
	})
	f.anyPort = true
	return f
}

// serve starts an httptest server and counts the requests it answers.
func serve(t *testing.T, h http.HandlerFunc) (*httptest.Server, *atomic.Int32) {
	t.Helper()
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		h(w, r)
	}))
	t.Cleanup(srv.Close)
	return srv, &hits
}

func port(t *testing.T, srv *httptest.Server) string {
	t.Helper()
	u, err := url.Parse(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return u.Port()
}

func TestFetchGuard(t *testing.T) {
	srv, hits := serve(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		fmt.Fprint(w, "<p>local</p>")
	})
	cases := map[string]string{
		"loopback address":           srv.URL,
		"name resolving to loopback": "http://localhost:" + port(t, srv) + "/",
		"name of a local device":     "http://printer.local/",
	}
	for name, u := range cases {
		t.Run(name, func(t *testing.T) {
			_, err := newTestFetcher(time.Second).Fetch(context.Background(), u)
			if !errors.Is(err, ErrBlocked) {
				t.Fatalf("err = %v, want ErrBlocked", err)
			}
		})
	}
	if n := hits.Load(); n != 0 {
		t.Errorf("handler hit %d times", n)
	}
}

func TestFetchSchemeAndPort(t *testing.T) {
	f := NewFetcher(FetchConfig{UserAgent: "OpenVatra/test"})
	for _, u := range []string{"http://example.com:8080/", "ftp://example.com/", "file:///C:/Windows/win.ini", "http:///x"} {
		t.Run(u, func(t *testing.T) {
			if _, err := f.Fetch(context.Background(), u); !errors.Is(err, ErrBlocked) {
				t.Fatalf("err = %v, want ErrBlocked", err)
			}
		})
	}
}

func TestFetchRedirects(t *testing.T) {
	var srv *httptest.Server
	srv, _ = serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/to-localhost":
			http.Redirect(w, r, "http://localhost:"+port(t, srv)+"/x", http.StatusFound)
		case r.URL.Path == "/to-router":
			http.Redirect(w, r, "http://router/", http.StatusFound)
		case strings.HasPrefix(r.URL.Path, "/chain/"):
			var left int
			fmt.Sscanf(r.URL.Path, "/chain/%d", &left)
			if left > 0 {
				http.Redirect(w, r, fmt.Sprintf("/chain/%d", left-1), http.StatusFound)
				return
			}
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, "<p>end of chain</p>")
		}
	})
	f := newTestFetcher(time.Second, "127.0.0.1")

	if _, err := f.Fetch(context.Background(), srv.URL+"/to-localhost"); !errors.Is(err, ErrBlocked) {
		t.Errorf("redirect to localhost: err = %v, want ErrBlocked", err)
	}
	if _, err := f.Fetch(context.Background(), srv.URL+"/to-router"); !errors.Is(err, ErrBlocked) {
		t.Errorf("redirect to a name without a dot: err = %v, want ErrBlocked", err)
	}
	if _, err := f.Fetch(context.Background(), srv.URL+"/chain/6"); !errors.Is(err, ErrRedirects) {
		t.Errorf("6 redirects: err = %v, want ErrRedirects", err)
	}
	p, err := f.Fetch(context.Background(), srv.URL+"/chain/5")
	if err != nil || p.Text != "end of chain" {
		t.Errorf("5 redirects: %+v, %v", p, err)
	}
}

func TestFetchContent(t *testing.T) {
	big := strings.Repeat("<p>a</p>", 3<<20/8)
	var ua atomic.Value
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) {
		ua.Store(r.Header.Get("User-Agent"))
		switch r.URL.Path {
		case "/html":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, "<title>Hi</title><h1>Head</h1><p>body text</p>")
		case "/text":
			w.Header().Set("Content-Type", "text/plain")
			fmt.Fprint(w, "  plain words \n")
		case "/png":
			w.Header().Set("Content-Type", "image/png")
			fmt.Fprint(w, "\x89PNG")
		case "/big":
			w.Header().Set("Content-Type", "text/html")
			fmt.Fprint(w, big)
		case "/slow":
			<-r.Context().Done()
		default:
			http.NotFound(w, r)
		}
	})
	f := newTestFetcher(time.Second, "127.0.0.1")
	ctx := context.Background()

	if p, err := f.Fetch(ctx, srv.URL+"/html"); err != nil || p != (Page{Title: "Hi", Text: "# Head\nbody text"}) {
		t.Errorf("html: %+v, %v", p, err)
	}
	if got := ua.Load(); got != "OpenVatra/test" {
		t.Errorf("User-Agent = %v", got)
	}
	if p, err := f.Fetch(ctx, srv.URL+"/text"); err != nil || p != (Page{Text: "plain words"}) {
		t.Errorf("text: %+v, %v", p, err)
	}
	for _, path := range []string{"/png", "/missing"} {
		if _, err := f.Fetch(ctx, srv.URL+path); !errors.Is(err, ErrNotPage) {
			t.Errorf("%s: err = %v, want ErrNotPage", path, err)
		}
	}

	p, err := f.Fetch(ctx, srv.URL+"/big")
	if err != nil {
		t.Fatalf("big: %v", err)
	}
	_, full := Extract(big)
	if lines := strings.Count(p.Text, "\n") + 1; len(p.Text) >= len(full) || lines != MaxPageBytes/len("<p>a</p>") {
		t.Errorf("big: %d lines of %d bytes, full page %d bytes", lines, len(p.Text), len(full))
	}

	start := time.Now()
	_, err = newTestFetcher(100*time.Millisecond, "127.0.0.1").Fetch(ctx, srv.URL+"/slow")
	if err == nil || time.Since(start) > time.Second {
		t.Errorf("slow: err = %v after %v", err, time.Since(start))
	}

	cancelled, cancel := context.WithCancel(ctx)
	cancel()
	if _, err := f.Fetch(cancelled, srv.URL+"/html"); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled: err = %v", err)
	}
}

func TestGet(t *testing.T) {
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/missing":
			w.Header().Set("Content-Type", "text/html")
			w.WriteHeader(http.StatusNotFound)
			fmt.Fprint(w, "<p>gone</p>")
		case "/pdf":
			w.Header().Set("Content-Type", "application/pdf")
			fmt.Fprint(w, "%PDF-1.4")
		default:
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			fmt.Fprint(w, "<p>hello</p>")
		}
	})
	f := newTestFetcher(time.Second, "127.0.0.1")
	ctx := context.Background()

	raw, err := f.Get(ctx, srv.URL+"/missing")
	if err != nil || raw.Status != 404 || raw.ContentType != "text/html" || raw.Body != nil {
		t.Errorf("404: %+v, %v", raw, err)
	}
	raw, err = f.Get(ctx, srv.URL+"/pdf")
	if err != nil || raw.Status != 200 || string(raw.Body) != "%PDF-1.4" || !raw.PDF {
		t.Errorf("pdf: %+v, %v", raw, err)
	}
	raw, err = f.Get(ctx, srv.URL+"/page")
	if err != nil || raw.Status != 200 || raw.ContentType != "text/html; charset=utf-8" || string(raw.Body) != "<p>hello</p>" {
		t.Errorf("html: %+v, %v", raw, err)
	}
}

func TestPageFrom(t *testing.T) {
	p, err := PageFrom("text/html; charset=utf-8", []byte("<html><head><title>Hi</title></head><body><p>text here</p></body></html>"))
	if err != nil || p.Title != "Hi" || !strings.Contains(p.Text, "text here") {
		t.Errorf("html: %+v, %v", p, err)
	}
	p, err = PageFrom("text/plain", []byte("  a\xffb \n"))
	if err != nil || p.Text != "a�b" {
		t.Errorf("plain: %q, %v", p.Text, err)
	}
	for _, ct := range []string{"application/json", ""} {
		if _, err := PageFrom(ct, []byte("{}")); !errors.Is(err, ErrNotPage) {
			t.Errorf("%q: err = %v", ct, err)
		}
	}
}

// threePages is a PDF whose second page has no text.
func threePages() []byte {
	text := func(words string) string {
		return stream("", "BT /F1 10 Tf 0 700 Td ("+words+") Tj ET"+filler)
	}
	return pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R 4 0 R 5 0 R]"+f1+">>",
		"<</Type/Page/Contents 6 0 R>>",
		"<</Type/Page/Contents 7 0 R>>",
		"<</Type/Page/Contents 8 0 R>>",
		text("first page"),
		stream("", ""),
		text("third page"),
	)
}

// bigPDF has its page behind padding of size bytes, so that a cut file has no text.
func bigPDF(size int) []byte {
	return pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[4 0 R]"+f1+">>",
		stream("", strings.Repeat("x", size)),
		"<</Type/Page/Contents 5 0 R>>",
		stream("", "BT /F1 10 Tf 0 700 Td (behind it) Tj ET"+filler),
	)
}

func TestFetchPDF(t *testing.T) {
	over := append([]byte("%PDF-1.7\n"), make([]byte, MaxPDFBytes+1-len("%PDF-1.7\n"))...)
	ended := make(chan bool, 1)
	var accept atomic.Value
	srv, _ := serve(t, func(w http.ResponseWriter, r *http.Request) {
		accept.Store(r.Header.Get("Accept"))
		kind := func(ct string) { w.Header().Set("Content-Type", ct) }
		switch r.URL.Path {
		case "/pages":
			kind("application/pdf")
			w.Write(threePages())
		case "/a.PDF":
			kind("application/octet-stream")
			w.Write(threePages())
		case "/moved":
			http.Redirect(w, r, "/a.PDF", http.StatusFound)
		case "/a.bin":
			kind("application/octet-stream")
			w.Write(threePages())
		case "/html":
			kind("application/pdf")
			fmt.Fprint(w, "<p>please sign in</p>")
		case "/over-length":
			kind("application/pdf")
			w.Header().Set("Content-Length", strconv.Itoa(len(over)))
			w.Write(over[:64<<10])
			w.(http.Flusher).Flush()
			select {
			case <-r.Context().Done():
				ended <- true
			case <-time.After(5 * time.Second):
				ended <- false
				w.Write(over[64<<10:])
			}
		case "/over":
			kind("application/pdf")
			w.(http.Flusher).Flush() // chunked: no length
			w.Write(over)
		case "/large":
			kind("application/pdf")
			w.Write(bigPDF(3 << 20))
		case "/half":
			kind("application/pdf")
			file := threePages()
			w.Header().Set("Content-Length", strconv.Itoa(len(file)))
			w.Write(file[:len(file)/2])
			w.(http.Flusher).Flush()
			<-r.Context().Done()
		}
	})
	f := newTestFetcher(5*time.Second, "127.0.0.1")
	ctx := context.Background()
	want := Page{Text: "--- Page 1 ---\nfirst page\n" + fillerText + "\n--- Page 3 ---\nthird page\n" + fillerText, Paged: true}

	for _, path := range []string{"/pages", "/a.PDF", "/moved"} {
		if p, err := f.Fetch(ctx, srv.URL+path); err != nil || p != want {
			t.Errorf("%s: %+v, %v", path, p, err)
		}
	}
	if got, _ := accept.Load().(string); !strings.Contains(got, "application/pdf") {
		t.Errorf("Accept = %q", got)
	}
	for _, path := range []string{"/a.bin", "/html", "/over", "/over-length"} {
		if _, err := f.Fetch(ctx, srv.URL+path); !errors.Is(err, ErrNotPage) {
			t.Errorf("%s: err = %v, want ErrNotPage", path, err)
		}
	}
	if !<-ended {
		t.Error("over-length: the connection stayed open")
	}
	p, err := f.Fetch(ctx, srv.URL+"/large")
	if err != nil || p.Text != "--- Page 1 ---\nbehind it\n"+fillerText {
		t.Errorf("large: %+v, %v", p, err)
	}

	start := time.Now()
	_, err = newTestFetcher(200*time.Millisecond, "127.0.0.1").Fetch(ctx, srv.URL+"/half")
	if !errors.Is(err, context.DeadlineExceeded) || time.Since(start) > 2*time.Second {
		t.Errorf("half: err = %v after %v", err, time.Since(start))
	}
}
