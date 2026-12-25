package search

import (
	"strings"
	"testing"
)

func TestSiteName(t *testing.T) {
	long := strings.Repeat("a.", 126) + "bb" // 254 characters
	cases := []struct {
		name string
		site string
		want bool
	}{
		{"two labels", "example.com", true},
		{"hyphen and four labels", "a.b-c.co.uk", true},
		{"punycode", "xn--mnchen-3ya.de", true},
		{"empty", "", false},
		{"one label", "example", false},
		{"upper case", "Example.com", false},
		{"with scheme", "https://example.com", false},
		{"with path", "example.com/a", false},
		{"wildcard", "*.example.com", false},
		{"leading dot", ".example.com", false},
		{"last dot", "example.com.", false},
		{"IP address", "192.168.0.1", false},
		{"254 characters", long, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := siteName(c.site); got != c.want {
				t.Errorf("siteName(%q) = %v, want %v", c.site, got, c.want)
			}
		})
	}
}

func TestFromBlocked(t *testing.T) {
	cases := []struct {
		url  string
		want bool
	}{
		{"https://example.com/x", true},
		{"http://docs.example.com/x", true},
		{"https://DOCS.Example.com:443/x", true},
		{"https://example.com./", true},
		{"https://notexample.com/", false},
		{"https://example.com.evil.org/", false},
		{"https://other.org/?u=example.com", false},
	}
	for _, c := range cases {
		t.Run(c.url, func(t *testing.T) {
			if got := fromBlocked(c.url, []string{"example.com"}); got != c.want {
				t.Errorf("fromBlocked(%q) = %v, want %v", c.url, got, c.want)
			}
		})
	}
}
