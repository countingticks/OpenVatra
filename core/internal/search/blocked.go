package search

import (
	"net/netip"
	"net/url"
	"slices"
	"strings"
)

// maxBlocked is the most sites the settings hold.
const maxBlocked = 200

// maxSiteName is the longest name DNS takes.
const maxSiteName = 253

// siteName reports whether s is a site as the settings hold it: lower-case ASCII labels of a-z, 0-9, - and _, at
// least two, 253 characters at most, and no IP address.
func siteName(s string) bool {
	if len(s) > maxSiteName {
		return false
	}
	if _, err := netip.ParseAddr(s); err == nil {
		return false
	}
	labels := strings.Split(s, ".")
	if len(labels) < 2 {
		return false
	}
	for _, label := range labels {
		if label == "" || strings.ContainsFunc(label, func(r rune) bool {
			return (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' && r != '_'
		}) {
			return false
		}
	}
	return true
}

// fromBlocked reports whether rawURL is on one of the sites or on a subdomain of one.
func fromBlocked(rawURL string, sites []string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	return slices.ContainsFunc(sites, func(site string) bool {
		return host == site || strings.HasSuffix(host, "."+site)
	})
}
