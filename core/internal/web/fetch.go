package web

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	ErrBlocked   = errors.New("address not allowed") // scheme, port, or a non-public address
	ErrNotPage   = errors.New("not a web page")      // status not 2xx, or a content type other than HTML, text or PDF
	ErrRedirects = errors.New("too many redirects")
)

// MaxPageBytes is how much of a body is read; the rest is left out.
const MaxPageBytes = 2 << 20

// MaxPDFBytes is the largest PDF that is read. A longer one isn't read at all: its end is needed.
const MaxPDFBytes = 10 << 20

const (
	defaultFetchTimeout = 5 * time.Second
	maxRedirects        = 5
)

// FetchConfig configures a Fetcher.
type FetchConfig struct {
	UserAgent string                 // sent on every request, e.g. "OpenVatra/1.2.3"
	Allow     func(host string) bool // hosts exempt from the address and port rules; nil = none (--search-base)
	Timeout   time.Duration          // whole request incl. redirects and body; 0 = 5 s
	Proxy     *url.URL               // http://host:port every request goes through; nil = none
}

// Page is a fetched page as the model reads it.
type Page struct {
	Title, Text string
	Paged       bool // Text has a line "--- Page N ---" before each page, as the text of an attached PDF has
}

// Fetcher GETs web pages from public addresses only: a page named by a search result must not reach the user's
// own machine or network (SSRF).
type Fetcher struct {
	cfg     FetchConfig
	client  *http.Client
	public  *publicOnly
	lookup  lookupFunc
	anyPort bool // tests only: lets the dial guard be reached on httptest's random port
}

// NewFetcher builds a Fetcher with its own transport: no proxy but c.Proxy, no cookie jar.
func NewFetcher(c FetchConfig) *Fetcher {
	if c.Timeout <= 0 {
		c.Timeout = defaultFetchTimeout
	}
	f := &Fetcher{cfg: c, public: newPublicOnly(nil), lookup: lookupIP}
	f.client = &http.Client{
		Transport: throughProxy(&http.Transport{
			Proxy:               nil, // never one of the environment: it would dial for us and skip the guard
			DialContext:         f.dial,
			ForceAttemptHTTP2:   true,
			TLSHandshakeTimeout: c.Timeout,
			MaxIdleConns:        10,
			IdleConnTimeout:     30 * time.Second,
		}, c.Proxy),
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > maxRedirects {
				return ErrRedirects
			}
			return f.check(req.Context(), req.URL)
		},
	}
	return f
}

// Close ends the connections that are kept open.
func (f *Fetcher) Close() { f.client.CloseIdleConnections() }

// Raw is a response as received. Body is read only for a 2xx HTML or text page, at most MaxPageBytes of it, or a
// 2xx PDF, whole and at most MaxPDFBytes.
type Raw struct {
	Status      int
	ContentType string // the header as sent
	Body        []byte
	PDF         bool // Body is a PDF
}

// Fetch GETs rawURL and returns its readable text. Downloading and reading a PDF share one Timeout.
func (f *Fetcher) Fetch(ctx context.Context, rawURL string) (Page, error) {
	ctx, cancel := context.WithTimeout(ctx, f.cfg.Timeout)
	defer cancel()
	raw, err := f.Get(ctx, rawURL)
	if err != nil {
		return Page{}, err
	}
	if raw.Status < 200 || raw.Status > 299 {
		return Page{}, fmt.Errorf("%w: status %d", ErrNotPage, raw.Status)
	}
	if !raw.PDF {
		return PageFrom(raw.ContentType, raw.Body)
	}
	pages, err := PDFText(ctx, raw.Body)
	if err != nil {
		return Page{}, err
	}
	var b strings.Builder
	for i, p := range pages {
		if p == "" {
			continue
		}
		if b.Len() > 0 {
			b.WriteByte('\n')
		}
		fmt.Fprintf(&b, "--- Page %d ---\n%s", i+1, p)
	}
	return Page{Text: b.String(), Paged: true}, nil
}

// Get GETs rawURL under the same address rules as Fetch and returns the response whatever its status. The body is
// read only for a 2xx HTML or text page or PDF.
func (f *Fetcher) Get(ctx context.Context, rawURL string) (Raw, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return Raw{}, ErrBlocked
	}
	tctx, cancel := context.WithTimeout(ctx, f.cfg.Timeout)
	defer cancel()
	if err := f.check(tctx, u); err != nil {
		if ctx.Err() != nil {
			return Raw{}, ctx.Err()
		}
		return Raw{}, err
	}
	req, err := http.NewRequestWithContext(tctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return Raw{}, ErrBlocked
	}
	req.Header.Set("User-Agent", f.cfg.UserAgent)
	req.Header.Set("Accept", "text/html, application/pdf;q=0.9, text/plain;q=0.9")

	resp, err := f.client.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return Raw{}, ctx.Err()
		}
		return Raw{}, err
	}
	defer resp.Body.Close()
	raw := Raw{Status: resp.StatusCode, ContentType: resp.Header.Get("Content-Type")}
	if raw.Status < 200 || raw.Status > 299 {
		return raw, nil
	}
	pdf := isPDF(raw.ContentType, resp.Request.URL)
	limit := int64(MaxPageBytes)
	switch {
	case pdf && resp.ContentLength > MaxPDFBytes:
		return raw, nil
	case pdf:
		limit = MaxPDFBytes + 1
	case !readable(raw.ContentType):
		return raw, nil
	}
	raw.Body, err = io.ReadAll(io.LimitReader(resp.Body, limit))
	if err != nil {
		if ctx.Err() != nil {
			return Raw{}, ctx.Err()
		}
		return Raw{}, err
	}
	if pdf {
		// A page or an error sent under a PDF's type isn't one, and a PDF cut at the limit can't be read.
		raw.PDF = len(raw.Body) <= MaxPDFBytes && bytes.Contains(raw.Body[:min(len(raw.Body), 1024)], []byte("%PDF-"))
		if !raw.PDF {
			raw.Body = nil
		}
	}
	return raw, nil
}

// isPDF goes by the type; a server that names none, or only bytes, is believed by the path of the final address.
func isPDF(contentType string, u *url.URL) bool {
	media, _, _ := mime.ParseMediaType(contentType)
	switch media {
	case "application/pdf", "application/x-pdf":
		return true
	case "application/octet-stream", "binary/octet-stream":
	default:
		if contentType != "" {
			return false
		}
	}
	return strings.HasSuffix(strings.ToLower(u.Path), ".pdf")
}

func readable(contentType string) bool {
	media, _, _ := mime.ParseMediaType(contentType)
	return media == "text/html" || media == "application/xhtml+xml" || media == "text/plain"
}

// PageFrom turns a body of the given content type into the text the model reads. Empty text is not an error.
func PageFrom(contentType string, body []byte) (Page, error) {
	media, _, _ := mime.ParseMediaType(contentType)
	switch media {
	case "text/plain":
		return Page{Text: strings.TrimSpace(strings.ToValidUTF8(string(body), string(utf8.RuneError)))}, nil
	case "text/html", "application/xhtml+xml":
		title, text := Extract(string(body))
		return Page{Title: title, Text: text}, nil
	}
	return Page{}, ErrNotPage
}

// check decides whether the first URL or a redirect target may be asked for. Behind a proxy that includes looking its
// name up: the proxy dials, so the guard in dial never sees the page's address.
func (f *Fetcher) check(ctx context.Context, u *url.URL) error {
	if err := f.checkURL(u); err != nil {
		return err
	}
	if f.cfg.Proxy == nil || f.allowed(u.Hostname()) {
		return nil
	}
	return f.public.public(ctx, f.lookup, u.Hostname())
}

// checkURL applies the scheme, name and port rules.
func (f *Fetcher) checkURL(u *url.URL) error {
	if u.Scheme != "http" && u.Scheme != "https" {
		return ErrBlocked
	}
	host := u.Hostname()
	if host == "" {
		return ErrBlocked
	}
	if f.allowed(host) {
		return nil
	}
	if localName(host) {
		return ErrBlocked
	}
	if f.anyPort {
		return nil
	}
	switch u.Port() {
	case "", "80", "443":
		return nil
	}
	return ErrBlocked
}

func (f *Fetcher) allowed(host string) bool {
	return f.cfg.Allow != nil && f.cfg.Allow(host)
}

// dial connects to addr: the request URL's host and port, or the proxy. Unless the host is allowed, the guard checks
// each address actually dialled, after DNS, so a public name resolving to a private address is refused too. The proxy
// may be on this PC or its network: the user typed it.
func (f *Fetcher) dial(ctx context.Context, network, addr string) (net.Conn, error) {
	d := &net.Dialer{Timeout: f.cfg.Timeout}
	if host, _, err := net.SplitHostPort(addr); err != nil || !(f.allowed(host) || f.isProxy(addr)) {
		d.Control = f.public.control
	}
	return d.DialContext(ctx, network, addr)
}

func (f *Fetcher) isProxy(addr string) bool {
	p := f.cfg.Proxy
	return p != nil && addr == net.JoinHostPort(p.Hostname(), p.Port())
}
