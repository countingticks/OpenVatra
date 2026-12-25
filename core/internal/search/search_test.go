package search_test

import (
	"bytes"
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/countingticks/openvatra/core/internal/search"
	"github.com/countingticks/openvatra/core/internal/web"
)

// fakeProvider plays the hosted providers (by path and header) or a SearXNG: it answers status with a one-result
// body and records each request.
type fakeProvider struct {
	*httptest.Server
	mu       sync.Mutex
	status   int
	body     string // "" = the body of the hosted provider the request is for
	requests []*http.Request
}

func hostedBody(r *http.Request) string {
	switch {
	case r.URL.Path == "/res/v1/web/search":
		return braveBody
	case r.URL.Path == "/html/":
		return duckBody
	case r.Header.Get("X-API-KEY") != "":
		return serperBody
	default:
		return tavilyBody
	}
}

func newFakeProvider(t *testing.T, body string) *fakeProvider {
	t.Helper()
	f := &fakeProvider{status: http.StatusOK, body: body}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.requests = append(f.requests, r.Clone(context.Background()))
		status, body := f.status, f.body
		f.mu.Unlock()
		if body == "" {
			body = hostedBody(r)
		}
		w.WriteHeader(status)
		fmt.Fprint(w, body)
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeProvider) setBody(body string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.body = body
}

func (f *fakeProvider) setStatus(status int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.status = status
}

func (f *fakeProvider) calls() []*http.Request {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]*http.Request(nil), f.requests...)
}

const (
	braveBody   = `{"web":{"results":[{"title":"Brave hit","url":"https://example.com/b","description":"from brave"}]}}`
	serperBody  = `{"organic":[{"title":"Google hit","link":"https://example.com/g","snippet":"from google"}]}`
	tavilyBody  = `{"results":[{"title":"Tavily hit","url":"https://example.com/t","content":"from tavily"}]}`
	duckBody    = `<div class="result"><a class="result__a" href="https://example.com/d">DuckDuckGo hit</a><a class="result__snippet">from ddg</a></div>`
	searxngBody = `{"results":[{"title":"SearXNG hit","url":"https://example.com/s","content":"from searxng"}]}`
)

// fixture is a Service on a temp folder whose live settings the test changes through set.
type fixture struct {
	svc      *search.Service
	brave    *fakeProvider // plays every hosted provider
	searxng  *fakeProvider
	dir      string
	log      *bytes.Buffer
	mu       sync.Mutex
	settings search.SearchSettings
}

func newFixture(t *testing.T, provider string) *fixture {
	t.Helper()
	f := &fixture{
		brave:   newFakeProvider(t, ""),
		searxng: newFakeProvider(t, searxngBody),
		dir:     t.TempDir(),
		log:     &bytes.Buffer{},
	}
	f.set(provider)
	f.svc = search.New(search.Config{
		Dir:        f.dir,
		Settings:   f.current,
		SearchBase: f.brave.URL,
		Version:    "1.2.3",
		Logger:     slog.New(slog.NewTextHandler(f.log, nil)),
	})
	return f
}

func (f *fixture) set(provider string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	u := f.searxng.URL
	f.settings = search.SearchSettings{Provider: provider, SearxngURL: &u}
}

func (f *fixture) current() search.SearchSettings {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.settings
}

func (f *fixture) block(sites ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.settings.BlockedDomains = sites
}

// proxy sets the proxy; "" = none.
func (f *fixture) proxy(address string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.settings.Proxy = nil
	if address != "" {
		f.settings.Proxy = &address
	}
}

// setKey saves Brave's key, skipping on systems without DPAPI.
func setKey(t *testing.T, svc *search.Service, key string) {
	t.Helper()
	setProviderKey(t, svc, "brave", key)
}

func setProviderKey(t *testing.T, svc *search.Service, provider, key string) {
	t.Helper()
	if err := svc.SetKey(provider, key); errors.Is(err, errors.ErrUnsupported) {
		t.Skip("no DPAPI on this system")
	} else if err != nil {
		t.Fatal(err)
	}
}

func ptr(s string) *string { return &s }

func TestValidate(t *testing.T) {
	const blockedMessage = "blockedDomains must be site names such as example.com, at most 200"
	cases := []struct {
		name string
		s    search.SearchSettings
		want string // "" = valid
	}{
		{"defaults", search.DefaultSettings(), ""},
		{"brave", search.SearchSettings{Provider: "brave"}, ""},
		{"google", search.SearchSettings{Provider: "google"}, ""},
		{"tavily", search.SearchSettings{Provider: "tavily"}, ""},
		{"searxng", search.SearchSettings{Provider: "searxng", SearxngURL: ptr("http://localhost:8888")}, ""},
		{"https with path", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("https://searx.example.org/sx/")}, ""},
		{"unknown provider", search.SearchSettings{Provider: "bing"}, "provider must be duckduckgo, brave, google, tavily or searxng"},
		{"empty provider", search.SearchSettings{}, "provider must be duckduckgo, brave, google, tavily or searxng"},
		{"not http", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("ftp://localhost")}, "searxngUrl must be an http or https address"},
		{"relative", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("localhost:8888")}, "searxngUrl must be an http or https address"},
		{"no host", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("http:///search")}, "searxngUrl must be an http or https address"},
		{"query", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("http://localhost:8888/?q=x")}, "searxngUrl must be an http or https address"},
		{"fragment", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("http://localhost:8888/#top")}, "searxngUrl must be an http or https address"},
		{"too long", search.SearchSettings{Provider: "duckduckgo", SearxngURL: ptr("http://localhost/" + strings.Repeat("a", 2000))}, "searxngUrl must be an http or https address"},
		{"searxng without url", search.SearchSettings{Provider: "searxng"}, "searxngUrl is required for SearXNG"},
		{"200 blocked sites", search.SearchSettings{Provider: "duckduckgo", BlockedDomains: slices.Repeat([]string{"example.com"}, 200)}, ""},
		{"201 blocked sites", search.SearchSettings{Provider: "duckduckgo", BlockedDomains: slices.Repeat([]string{"example.com"}, 201)}, blockedMessage},
		{"blocked address", search.SearchSettings{Provider: "duckduckgo", BlockedDomains: []string{"https://example.com"}}, blockedMessage},
	}
	proxies := map[string]bool{
		"http://localhost:8080":                         true,
		"http://10.0.0.2:3128/":                         true,
		"http://[::1]:8080":                             true,
		"https://proxy:8080":                            false,
		"socks5://localhost:1080":                       false,
		"localhost:8080":                                false,
		"http://localhost":                              false,
		"http://localhost:0":                            false,
		"http://localhost:65536":                        false,
		"http://:8080":                                  false,
		"http://user:pass@localhost:8080":               false,
		"http://localhost:8080/path":                    false,
		"http://localhost:8080/?a=1":                    false,
		"http://localhost:8080/#a":                      false,
		"http://" + strings.Repeat("a", 2000) + ":8080": false,
		"": false,
	}
	for proxy, valid := range proxies {
		want := ""
		if !valid {
			want = "proxy must be an address such as http://localhost:8080"
		}
		cases = append(cases, struct {
			name string
			s    search.SearchSettings
			want string
		}{"proxy " + proxy[:min(len(proxy), 40)], search.SearchSettings{Provider: "duckduckgo", Proxy: &proxy}, want})
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := c.s.Validate()
			got := ""
			if err != nil {
				got = err.Error()
			}
			if got != c.want {
				t.Errorf("Validate() = %q, want %q", got, c.want)
			}
		})
	}
}

func TestBraveUsesTheSavedKey(t *testing.T) {
	f := newFixture(t, "brave")
	ctx := context.Background()
	if _, err := f.svc.Search(ctx, "q", 3); !errors.Is(err, web.ErrNoKey) {
		t.Fatalf("no key: %v, want ErrNoKey", err)
	}
	setKey(t, f.svc, "  brave-key-1  ")
	res, err := f.svc.Search(ctx, "q", 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 1 || res[0].Title != "Brave hit" {
		t.Errorf("results %+v, want the Brave hit", res)
	}
	calls := f.brave.calls()
	if len(calls) != 1 || calls[0].Header.Get("X-Subscription-Token") != "brave-key-1" {
		t.Fatalf("Brave got %d calls, want one carrying the trimmed key", len(calls))
	}
	if ua := calls[0].Header.Get("User-Agent"); ua != "OpenVatra/1.2.3" {
		t.Errorf("User-Agent %q, want OpenVatra/1.2.3", ua)
	}
	if !f.svc.Status().KeySet {
		t.Error("KeySet false after SetKey")
	}
	if err := f.svc.DeleteKey("brave"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Search(ctx, "q", 3); !errors.Is(err, web.ErrNoKey) {
		t.Errorf("after DeleteKey: %v, want ErrNoKey", err)
	}
	if f.svc.Status().KeySet {
		t.Error("KeySet true after DeleteKey")
	}
	if err := f.svc.DeleteKey("brave"); err != nil {
		t.Errorf("DeleteKey with no key: %v, want nil", err)
	}
}

func TestDefaultIsDuckDuckGoWithNoKey(t *testing.T) {
	if p := search.DefaultSettings().Provider; p != "duckduckgo" {
		t.Fatalf("default provider %q, want duckduckgo", p)
	}
	f := newFixture(t, "duckduckgo")
	res, err := f.svc.Search(context.Background(), "q", 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 1 || res[0].Title != "DuckDuckGo hit" || res[0].URL != "https://example.com/d" {
		t.Errorf("results %+v, want the DuckDuckGo hit", res)
	}
	if st := f.svc.Status(); st.KeySet || !st.Ready {
		t.Errorf("Status %+v, want ready with no key", st)
	}
	if err := f.svc.SetKey("duckduckgo", "k"); !errors.Is(err, search.ErrKeyProvider) {
		t.Errorf("SetKey(duckduckgo) = %v, want ErrKeyProvider", err)
	}
}

func TestEachKeyedProviderHasItsOwnKey(t *testing.T) {
	f := newFixture(t, "google")
	setProviderKey(t, f.svc, "google", "serper-key")
	setProviderKey(t, f.svc, "tavily", "tavily-key")
	res, err := f.svc.Search(context.Background(), "q", 3)
	if err != nil || len(res) != 1 || res[0].Title != "Google hit" {
		t.Fatalf("google: %+v, %v", res, err)
	}
	f.set("tavily")
	res, err = f.svc.Search(context.Background(), "q", 3)
	if err != nil || len(res) != 1 || res[0].Title != "Tavily hit" {
		t.Fatalf("tavily: %+v, %v", res, err)
	}
	calls := f.brave.calls()
	if calls[0].Header.Get("X-API-KEY") != "serper-key" || calls[1].Header.Get("Authorization") != "Bearer tavily-key" {
		t.Errorf("headers %v and %v, want each provider's own key", calls[0].Header, calls[1].Header)
	}
	if st := f.svc.Status(); !st.KeySet || !st.Ready {
		t.Errorf("tavily with its key: %+v, want KeySet and Ready", st)
	}
	f.set("brave")
	if st := f.svc.Status(); st.KeySet || st.Ready {
		t.Errorf("Brave with only Serper's and Tavily's keys saved: %+v, want neither KeySet nor Ready", st)
	}
	for _, name := range []string{"search-google.key", "search-tavily.key"} {
		if _, err := os.Stat(filepath.Join(f.dir, "secrets", name)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := f.svc.DeleteKey("google"); err != nil {
		t.Fatal(err)
	}
	f.set("google")
	if _, err := f.svc.Search(context.Background(), "q", 3); search.Reason(err) != "No Serper key is saved." {
		t.Errorf("after DeleteKey: %q", search.Reason(err))
	}
}

func TestSearchFollowsTheLiveSetting(t *testing.T) {
	f := newFixture(t, "brave")
	setKey(t, f.svc, "k")
	if _, err := f.svc.Search(context.Background(), "q", 3); err != nil {
		t.Fatal(err)
	}
	f.set("searxng")
	res, err := f.svc.Search(context.Background(), "q", 3)
	if err != nil {
		t.Fatal(err)
	}
	if len(res) != 1 || res[0].Title != "SearXNG hit" {
		t.Errorf("results %+v, want the SearXNG hit", res)
	}
	if b, s := len(f.brave.calls()), len(f.searxng.calls()); b != 1 || s != 1 {
		t.Errorf("Brave %d and SearXNG %d calls, want 1 and 1", b, s)
	}
	if st := f.svc.Status(); st.Provider != "searxng" || st.SearxngURL == nil || *st.SearxngURL != f.searxng.URL {
		t.Errorf("Status %+v, want the live searxng settings", st)
	}
}

func TestSetKeyRejectsBadKeys(t *testing.T) {
	for name, key := range map[string]string{
		"blank":        "  ",
		"201 chars":    strings.Repeat("k", 201),
		"inner space":  "abc def",
		"non-ascii":    "kéy",
		"control char": "ab\x01c",
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t, "brave")
			if err := f.svc.SetKey("brave", key); !errors.Is(err, search.ErrBadKey) {
				t.Errorf("SetKey = %v, want ErrBadKey", err)
			}
			if _, err := os.Stat(filepath.Join(f.dir, "secrets", "search.key")); !errors.Is(err, os.ErrNotExist) {
				t.Errorf("key file written: %v", err)
			}
		})
	}
}

func TestTest(t *testing.T) {
	cases := []struct {
		name     string
		provider string
		key      string
		status   int // the provider's answer
		want     search.SearchTestResult
	}{
		{"brave works", "brave", "k", http.StatusOK, search.SearchTestResult{OK: true, Message: "Search works."}},
		{"searxng works", "searxng", "", http.StatusOK, search.SearchTestResult{OK: true, Message: "Search works."}},
		{"no key", "brave", "", http.StatusOK, search.SearchTestResult{Message: "No Brave Search key is saved."}},
		{"key refused", "brave", "k", http.StatusUnauthorized, search.SearchTestResult{Message: "Brave Search refused the key."}},
		{"duckduckgo works", "duckduckgo", "", http.StatusOK, search.SearchTestResult{OK: true, Message: "Search works."}},
		{"duckduckgo turned away", "duckduckgo", "", http.StatusAccepted, search.SearchTestResult{Message: "DuckDuckGo turned the search away for now; try again later or choose another provider in Settings › Chat."}},
		{"quota", "brave", "k", http.StatusTooManyRequests, search.SearchTestResult{Message: "The search quota is used up for now."}},
		{"searxng json off", "searxng", "", http.StatusForbidden, search.SearchTestResult{Message: "SearXNG didn't answer in JSON; turn on the json format in its settings."}},
		{"server error", "searxng", "", http.StatusInternalServerError, search.SearchTestResult{Message: "The search service didn't answer."}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t, c.provider)
			if c.key != "" {
				setKey(t, f.svc, c.key)
			}
			f.brave.setStatus(c.status)
			f.searxng.setStatus(c.status)
			if got := f.svc.Test(context.Background()); got != c.want {
				t.Errorf("Test() = %+v, want %+v", got, c.want)
			}
		})
	}
}

func TestReason(t *testing.T) {
	cases := []struct {
		err  error
		want string
	}{
		{web.ErrNoKey, "No key is saved."},
		{web.ErrKeyRefused, "The search provider refused the key."},
		{web.ErrTurnedAway, "The search provider turned the search away for now; try again later or choose another provider in Settings › Chat."},
		{fmt.Errorf("wrapped: %w", web.ErrQuota), "The search quota is used up for now."},
		{web.ErrFormat, "SearXNG didn't answer in JSON; turn on the json format in its settings."},
		{web.ErrProxy, proxyReason},
		{web.ErrUnavailable, "The search service didn't answer."},
	}
	for _, c := range cases {
		t.Run(c.err.Error(), func(t *testing.T) {
			if got := search.Reason(c.err); got != c.want {
				t.Errorf("Reason = %q, want %q", got, c.want)
			}
		})
	}
}

const proxyReason = "The web search proxy didn't answer or refused the connection; check it in Settings › Chat."

// closedProxy is the address of a proxy that no longer listens.
func closedProxy(t *testing.T) string {
	t.Helper()
	p := newFakeProvider(t, "")
	p.Close()
	return p.URL
}

func TestProxy(t *testing.T) {
	ctx := context.Background()
	find := func(t *testing.T, f *fixture, want string) {
		t.Helper()
		if res, err := f.svc.Search(ctx, "q", 3); err != nil || len(res) != 1 || res[0].Title != want {
			t.Fatalf("Search = %+v, %v; want %s", res, err, want)
		}
	}
	// the proxy answers for the providers itself, so a request it got is not in theirs
	count := func(t *testing.T, name string, p *fakeProvider, want int) {
		t.Helper()
		if n := len(p.calls()); n != want {
			t.Errorf("%s got %d requests, want %d", name, n, want)
		}
	}

	t.Run("a SearXNG on this PC is asked directly", func(t *testing.T) {
		f, proxy := newFixture(t, "searxng"), newFakeProvider(t, "")
		f.proxy(proxy.URL)
		find(t, f, "SearXNG hit")
		count(t, "the proxy", proxy, 0)
		count(t, "SearXNG", f.searxng, 1)
	})

	t.Run("the live setting decides for searches and pages", func(t *testing.T) {
		f, proxy := newFixture(t, "brave"), newFakeProvider(t, "")
		setKey(t, f.svc, "k")
		f.proxy(proxy.URL)
		find(t, f, "Brave hit")
		count(t, "the proxy", proxy, 1)
		count(t, "Brave", f.brave, 0)
		_, _ = f.svc.Fetch(ctx, f.brave.URL+"/page")
		count(t, "the proxy", proxy, 2)
		count(t, "the page's site", f.brave, 0)

		f.proxy("")
		find(t, f, "Brave hit")
		_, _ = f.svc.Fetch(ctx, f.brave.URL+"/page")
		count(t, "the proxy", proxy, 2)
		count(t, "Brave and the page's site", f.brave, 2)
	})

	t.Run("a closed port has its own sentence", func(t *testing.T) {
		f := newFixture(t, "duckduckgo")
		f.proxy(closedProxy(t))
		if got := f.svc.Test(ctx); got != (search.SearchTestResult{Message: proxyReason}) {
			t.Errorf("Test = %+v", got)
		}
	})
}

func TestNothingLogsTheKeyOrQuery(t *testing.T) {
	f := newFixture(t, "brave")
	const key, query = "secret-key-value", "private-query-words"
	setKey(t, f.svc, key)
	if _, err := f.svc.Search(context.Background(), query, 3); err != nil {
		t.Fatal(err)
	}
	f.brave.setStatus(http.StatusUnauthorized)
	f.svc.Test(context.Background())
	if _, err := f.svc.Search(context.Background(), query, 3); err == nil {
		t.Fatal("Search with a refused key succeeded")
	}
	proxy := closedProxy(t)
	f.proxy(proxy)
	f.svc.Test(context.Background())
	if _, err := f.svc.Search(context.Background(), query, 3); !errors.Is(err, web.ErrProxy) {
		t.Fatalf("Search through a closed proxy: %v, want ErrProxy", err)
	}
	for _, s := range []string{key, query, strings.TrimPrefix(proxy, "http://")} {
		if strings.Contains(f.log.String(), s) {
			t.Errorf("the log contains %q:\n%s", s, f.log)
		}
	}
}

func TestBlockedSites(t *testing.T) {
	// 12 results, those at places 1, 2 and 5 on the blocked site
	blocked := map[int]string{1: "blocked.example", 2: "docs.blocked.example", 5: "www.blocked.example"}
	var hits []string
	for place := 1; place <= 12; place++ {
		host := cmp.Or(blocked[place], "allowed.example")
		hits = append(hits, fmt.Sprintf(`{"title":"Hit %d","url":"https://%s/%d","content":"text"}`, place, host, place))
	}
	body := `{"results":[` + strings.Join(hits, ",") + `]}`
	// newBlockedFixture plays those results as the SearXNG the settings name.
	newBlockedFixture := func(t *testing.T) *fixture {
		f := newFixture(t, "searxng")
		f.searxng.setBody(body)
		return f
	}
	titles := func(res []web.Result) []string {
		var out []string
		for _, r := range res {
			out = append(out, r.Title)
		}
		return out
	}
	ctx := context.Background()

	t.Run("the next results take their places", func(t *testing.T) {
		f := newBlockedFixture(t)
		f.block("blocked.example")
		res, err := f.svc.Search(ctx, "q", 8)
		want := []string{"Hit 3", "Hit 4", "Hit 6", "Hit 7", "Hit 8", "Hit 9", "Hit 10", "Hit 11"}
		if err != nil || !slices.Equal(titles(res), want) {
			t.Errorf("Search = %v, %v; want %v", titles(res), err, want)
		}
	})

	t.Run("Brave is asked for more only with a blocked site", func(t *testing.T) {
		f := newFixture(t, "brave")
		setKey(t, f.svc, "k")
		if _, err := f.svc.Search(ctx, "q", 8); err != nil {
			t.Fatal(err)
		}
		f.block("blocked.example")
		if _, err := f.svc.Search(ctx, "q", 8); err != nil {
			t.Fatal(err)
		}
		calls := f.brave.calls()
		if len(calls) != 2 || calls[0].URL.Query().Get("count") != "8" || calls[1].URL.Query().Get("count") != "20" {
			t.Errorf("%d calls, want counts 8 then 20", len(calls))
		}
	})

	t.Run("all blocked", func(t *testing.T) {
		f := newBlockedFixture(t)
		f.block("blocked.example", "allowed.example")
		res, err := f.svc.Search(ctx, "q", 8)
		if err != nil || len(res) != 0 {
			t.Errorf("Search = %v, %v; want no results and no error", titles(res), err)
		}
	})

	t.Run("blocked after the service was made", func(t *testing.T) {
		f := newBlockedFixture(t)
		res, err := f.svc.Search(ctx, "q", 8)
		if err != nil || len(res) != 8 || res[0].Title != "Hit 1" {
			t.Fatalf("before: %v, %v", titles(res), err)
		}
		f.block("blocked.example")
		res, err = f.svc.Search(ctx, "q", 8)
		if err != nil || len(res) != 8 || res[0].Title != "Hit 3" {
			t.Errorf("after: %v, %v", titles(res), err)
		}
	})
}
