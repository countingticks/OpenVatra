package web

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const searchDialTimeout = 5 * time.Second

// ErrProxy: the proxy couldn't be reached or refused to pass a request on.
var ErrProxy = errors.New("proxy unavailable")

// lookupFunc is net.DefaultResolver's lookup; tests replace it.
type lookupFunc func(ctx context.Context, host string) ([]netip.Addr, error)

func lookupIP(ctx context.Context, host string) ([]netip.Addr, error) {
	return net.DefaultResolver.LookupNetIP(ctx, "ip", host)
}

// public reports whether host is only at public addresses, as this PC finds them: nil, ErrBlocked, or the lookup's
// error. One address that isn't public is enough to refuse a name: a proxy picks which one it uses.
func (p *publicOnly) public(ctx context.Context, lookup lookupFunc, host string) error {
	if localName(host) {
		return ErrBlocked
	}
	name := strings.TrimSuffix(host, ".")
	if ip, err := netip.ParseAddr(name); err == nil {
		if p.blocked(ip) {
			return ErrBlocked
		}
		return nil
	}
	// No real name ends in a number. It is an old way to write an IPv4 address (0177.0.0.1), which a proxy may read
	// as another address than this PC does.
	if last, _ := utf8.DecodeRuneInString(name[strings.LastIndexByte(name, '.')+1:]); unicode.IsDigit(last) {
		return ErrBlocked
	}
	found, err := lookup(ctx, host)
	if err != nil {
		return err
	}
	for _, a := range found {
		if p.blocked(a) {
			return ErrBlocked
		}
	}
	if len(found) == 0 {
		return ErrBlocked
	}
	return nil
}

var localAddresses = newPublicOnly(nil)

// Local reports whether host is on this PC or its network: a local name, an address that isn't public, or a name
// with such an address. A name that can't be looked up isn't.
func Local(ctx context.Context, host string) bool {
	return local(ctx, lookupIP, host)
}

func local(ctx context.Context, lookup lookupFunc, host string) bool {
	return errors.Is(localAddresses.public(ctx, lookup, host), ErrBlocked)
}

// NewClient is the client the searchers use: 10 s for a whole search, through proxy when it isn't nil, and never
// through a proxy of the environment.
func NewClient(proxy *url.URL) *http.Client {
	return &http.Client{
		Timeout: defaultSearchTimeout,
		Transport: throughProxy(&http.Transport{
			Proxy: nil,
			// Shorter than the whole search, to tell a proxy that doesn't answer from a search service that doesn't.
			DialContext:         (&net.Dialer{Timeout: searchDialTimeout}).DialContext,
			ForceAttemptHTTP2:   true,
			TLSHandshakeTimeout: defaultSearchTimeout,
			MaxIdleConns:        10,
			IdleConnTimeout:     90 * time.Second,
		}, proxy),
	}
}

// throughProxy makes t send every request to proxy, with ErrProxy for what the proxy itself does wrong. Without a
// proxy t stays as it is.
func throughProxy(t *http.Transport, proxy *url.URL) http.RoundTripper {
	if proxy == nil {
		return t
	}
	t.Proxy = http.ProxyURL(proxy)
	t.OnProxyConnectResponse = func(_ context.Context, _ *url.URL, _ *http.Request, resp *http.Response) error {
		if resp.StatusCode != http.StatusOK {
			return ErrProxy
		}
		return nil
	}
	return proxied{t}
}

// proxied is a transport that has a proxy.
type proxied struct{ *http.Transport }

func (p proxied) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := p.Transport.RoundTrip(req)
	if err != nil {
		if op, ok := errors.AsType[*net.OpError](err); ok && op.Op == "proxyconnect" {
			return nil, ErrProxy // the cause names the proxy's address, which is never logged
		}
		return nil, err
	}
	// In an https page the 407 is the site's own: the proxy only passes the bytes on.
	if resp.StatusCode == http.StatusProxyAuthRequired && req.URL.Scheme == "http" {
		_ = resp.Body.Close()
		return nil, ErrProxy
	}
	return resp, nil
}
