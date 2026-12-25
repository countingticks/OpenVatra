// Package search is web search as the app sets it up: it owns the "search" config section, keeps the providers'
// keys (DPAPI-encrypted in data/secrets/) and picks the provider for each search. internal/web does the searching and
// fetching. Nothing here logs a query, URL or key.
package search

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/web"
)

// ID is the config section this package owns.
const ID = "search"

const (
	maxURLChars = 2000
	testTimeout = 10 * time.Second
)

// SearchSettings is the "search" config section.
type SearchSettings struct {
	Provider       string   `json:"provider" enum:"duckduckgo,brave,google,tavily,searxng"`
	SearxngURL     *string  `json:"searxngUrl" doc:"your SearXNG's address, e.g. http://localhost:8888; null = none"`
	BlockedDomains []string `json:"blockedDomains,omitempty" doc:"sites whose pages searches leave out, with their subdomains, e.g. example.com; at most 200"`
	Proxy          *string  `json:"proxy,omitempty" doc:"a proxy for searches and the pages they read, e.g. http://localhost:8080; absent = none"`
}

// DefaultSettings is DuckDuckGo: it needs no key, so the globe works without setup (decision 62).
func DefaultSettings() SearchSettings { return SearchSettings{Provider: "duckduckgo"} }

// providerNames are the names a failed search shows; "google" is Google's results through Serper.
var providerNames = map[string]string{
	"duckduckgo": "DuckDuckGo",
	"brave":      "Brave Search",
	"google":     "Serper",
	"tavily":     "Tavily",
	"searxng":    "SearXNG",
}

// NeedsKey reports whether a provider searches only with a saved key.
func NeedsKey(provider string) bool {
	return provider == "brave" || provider == "google" || provider == "tavily"
}

// Validate checks the provider, the SearXNG address, the blocked sites and the proxy.
func (s SearchSettings) Validate() error {
	if _, ok := providerNames[s.Provider]; !ok {
		return errors.New("provider must be duckduckgo, brave, google, tavily or searxng")
	}
	if s.SearxngURL != nil && !validURL(*s.SearxngURL) {
		return errors.New("searxngUrl must be an http or https address")
	}
	if s.Provider == "searxng" && s.SearxngURL == nil {
		return errors.New("searxngUrl is required for SearXNG")
	}
	if len(s.BlockedDomains) > maxBlocked ||
		slices.ContainsFunc(s.BlockedDomains, func(d string) bool { return !siteName(d) }) {
		return errors.New("blockedDomains must be site names such as example.com, at most 200")
	}
	if s.Proxy != nil {
		if _, ok := parseProxy(*s.Proxy); !ok {
			return errors.New("proxy must be an address such as http://localhost:8080")
		}
	}
	return nil
}

// parseProxy takes exactly http://host:port, with or without a slash at the end.
func parseProxy(raw string) (*url.URL, bool) {
	if utf8.RuneCountInString(raw) > maxURLChars {
		return nil, false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || strings.TrimSuffix(raw, "/") != "http://"+u.Host {
		return nil, false
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	return u, err == nil && port != 0
}

func validURL(raw string) bool {
	if utf8.RuneCountInString(raw) > maxURLChars {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" &&
		u.RawQuery == "" && !u.ForceQuery && u.Fragment == ""
}

// Config is what a Service needs.
type Config struct {
	Dir        string                // the data folder; keys are in Dir/secrets/
	Settings   func() SearchSettings // the live section
	SearchBase string                // "" = each provider's own address; --search-base plays all of them
	Version    string                // for the User-Agent "OpenVatra/<version>"
	Client     *http.Client          // tests only: for every search, proxy or not; nil = web's own
	Logger     *slog.Logger          // nil = discard
}

// Service searches with the provider the live settings name and fetches the pages found.
type Service struct {
	cfg       Config
	userAgent string
	log       *slog.Logger
	pages     web.FetchConfig // without a proxy

	mu      sync.Mutex
	keys    map[string]string // provider → its key, once read (or set or deleted) since New; "" = none usable
	proxy   string            // the one fetcher and client were made for; "" = none
	fetcher *web.Fetcher
	client  *http.Client // nil = web's own, without a proxy
}

// SearchStatus is the search setup as clients see it; the key itself is never in it.
type SearchStatus struct {
	Provider   string  `json:"provider" enum:"duckduckgo,brave,google,tavily,searxng"`
	SearxngURL *string `json:"searxngUrl"`
	KeySet     bool    `json:"keySet" doc:"a key is saved for the current provider; the key itself is never returned"`
	Ready      bool    `json:"ready" doc:"a search can run: the provider has the key it needs"`
}

// SearchTestResult is the outcome of one test search.
type SearchTestResult struct {
	OK      bool   `json:"ok"`
	Message string `json:"message" doc:"one sentence for the user"`
}

var (
	ErrBadKey      = errors.New("bad search key")
	ErrKeyProvider = errors.New("provider takes no key")
)

// providerError names the provider a search failed with, for Reason.
type providerError struct {
	provider string
	err      error
}

func (e *providerError) Error() string { return e.provider + ": " + e.err.Error() }
func (e *providerError) Unwrap() error { return e.err }

// New builds a Service; the key file is read on first need.
func New(c Config) *Service {
	log := c.Logger
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	s := &Service{cfg: c, userAgent: "OpenVatra/" + c.Version, log: log, keys: map[string]string{}}
	fc := web.FetchConfig{UserAgent: s.userAgent}
	if c.SearchBase != "" {
		// the local test server that plays the providers also serves the pages its results name
		if u, err := url.Parse(c.SearchBase); err == nil && u.Hostname() != "" {
			allowed := u.Hostname()
			fc.Allow = func(host string) bool { return host == allowed }
		}
	}
	s.pages, s.fetcher = fc, web.NewFetcher(fc)
	return s
}

// through is the fetcher and the searchers' client for the proxy in set, made again when it changed. What still uses
// the old ones finishes with them.
func (s *Service) through(set SearchSettings) (*web.Fetcher, *http.Client, error) {
	raw := ""
	if set.Proxy != nil {
		raw = *set.Proxy
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if raw == s.proxy {
		return s.fetcher, s.client, nil
	}
	pages := s.pages
	var client *http.Client
	if raw != "" {
		proxy, ok := parseProxy(raw)
		if !ok {
			return nil, nil, web.ErrProxy // unreachable: Validate admits only good ones. Never go around it.
		}
		pages.Proxy, client = proxy, web.NewClient(proxy)
	}
	s.fetcher.Close()
	if s.client != nil {
		s.client.CloseIdleConnections()
	}
	s.proxy, s.fetcher, s.client = raw, web.NewFetcher(pages), client
	return s.fetcher, s.client, nil
}

// Status is the live settings and whether a usable key is saved.
func (s *Service) Status() SearchStatus {
	set := s.settings()
	keySet := NeedsKey(set.Provider) && s.currentKey(set.Provider) != ""
	return SearchStatus{Provider: set.Provider, SearxngURL: set.SearxngURL, KeySet: keySet,
		Ready: keySet || !NeedsKey(set.Provider)}
}

// settings is the live "search" section.
func (s *Service) settings() SearchSettings {
	if s.cfg.Settings == nil {
		return DefaultSettings()
	}
	return s.cfg.Settings()
}

// Search runs one query with the configured provider; web's errors come back wrapped with the provider's name.
// Results from blocked sites are left out, and those after them take their places.
func (s *Service) Search(ctx context.Context, query string, n int) ([]web.Result, error) {
	set := s.settings()
	searcher, err := s.searcher(ctx, set)
	if err != nil {
		return nil, err
	}
	ask := n
	if len(set.BlockedDomains) > 0 {
		ask = web.MaxAsked
	}
	res, err := searcher.Search(ctx, query, ask)
	if err != nil {
		return nil, &providerError{provider: set.Provider, err: err}
	}
	if len(set.BlockedDomains) > 0 {
		res = slices.DeleteFunc(res, func(r web.Result) bool { return fromBlocked(r.URL, set.BlockedDomains) })
		res = res[:min(len(res), n)]
	}
	return res, nil
}

func (s *Service) searcher(ctx context.Context, set SearchSettings) (web.Searcher, error) {
	_, client, err := s.through(set)
	if err != nil {
		return nil, &providerError{provider: set.Provider, err: err}
	}
	if s.cfg.Client != nil {
		client = s.cfg.Client
	}
	base := s.cfg.SearchBase
	keyed := web.KeyedConfig{BaseURL: base, Key: s.currentKey(set.Provider), Client: client, UserAgent: s.userAgent}
	switch set.Provider {
	case "duckduckgo":
		return web.NewDuckDuckGo(base, client, s.userAgent), nil
	case "brave":
		return web.NewBrave(keyed), nil
	case "google":
		return web.NewSerper(keyed), nil
	case "tavily":
		return web.NewTavily(keyed), nil
	case "searxng":
		u := ""
		if set.SearxngURL != nil {
			u = *set.SearxngURL
		}
		if set.Proxy != nil && s.cfg.Client == nil && onOwnNetwork(ctx, u) {
			client = nil // a proxy elsewhere can't reach it
		}
		sx, err := web.NewSearXNG(u, client, s.userAgent)
		if err != nil {
			return nil, &providerError{provider: set.Provider, err: err}
		}
		return sx, nil
	default:
		// unreachable: Validate admits only the providers above
		return nil, errors.New("unknown search provider " + set.Provider)
	}
}

func onOwnNetwork(ctx context.Context, address string) bool {
	u, err := url.Parse(address)
	return err == nil && web.Local(ctx, u.Hostname())
}

// Fetch reads one page through the public-only fetcher.
func (s *Service) Fetch(ctx context.Context, url string) (web.Page, error) {
	fetcher, _, err := s.through(s.settings())
	if err != nil {
		return web.Page{}, err
	}
	return fetcher.Fetch(ctx, url)
}

// Test runs one search for "test" within 10 s.
func (s *Service) Test(ctx context.Context) SearchTestResult {
	ctx, cancel := context.WithTimeout(ctx, testTimeout)
	defer cancel()
	if _, err := s.Search(ctx, "test", 1); err != nil {
		return SearchTestResult{OK: false, Message: Reason(err)}
	}
	return SearchTestResult{OK: true, Message: "Search works."}
}

// Reason is the sentence a failed search shows (decision 50).
func Reason(err error) string {
	name, keyOf := "The search provider", "No "
	if pe, ok := errors.AsType[*providerError](err); ok {
		name = providerNames[pe.provider]
		keyOf += name + " "
	}
	switch {
	case errors.Is(err, web.ErrNoKey):
		return keyOf + "key is saved."
	case errors.Is(err, web.ErrKeyRefused):
		return name + " refused the key."
	case errors.Is(err, web.ErrQuota):
		return "The search quota is used up for now."
	case errors.Is(err, web.ErrTurnedAway):
		return name + " turned the search away for now; try again later or choose another provider in Settings › Chat."
	case errors.Is(err, web.ErrFormat):
		return "SearXNG didn't answer in JSON; turn on the json format in its settings."
	case errors.Is(err, web.ErrProxy):
		return "The web search proxy didn't answer or refused the connection; check it in Settings › Chat."
	default:
		return "The search service didn't answer."
	}
}
