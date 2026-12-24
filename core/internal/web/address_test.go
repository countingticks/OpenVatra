package web

import (
	"errors"
	"net"
	"net/netip"
	"testing"
	"time"
)

// interfaces lists cidrs as this PC's own addresses, each with its mask.
func interfaces(t *testing.T, cidrs ...string) func() ([]net.Addr, error) {
	t.Helper()
	var out []net.Addr
	for _, c := range cidrs {
		ip, n, err := net.ParseCIDR(c)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, &net.IPNet{IP: ip, Mask: n.Mask})
	}
	return func() ([]net.Addr, error) { return out, nil }
}

func checkBlocked(t *testing.T, p *publicOnly, cases map[string]bool) {
	t.Helper()
	for ip, want := range cases {
		t.Run(ip, func(t *testing.T) {
			if got := p.blocked(netip.MustParseAddr(ip)); got != want {
				t.Errorf("blocked(%s) = %v, want %v", ip, got, want)
			}
		})
	}
}

func TestBlocked(t *testing.T) {
	checkBlocked(t, newPublicOnly(interfaces(t)), map[string]bool{
		"127.0.0.1": true, "10.1.2.3": true, "172.16.0.1": true, "192.168.1.1": true, "169.254.169.254": true,
		"100.64.0.1": true, "0.0.0.0": true, "224.0.0.1": true, "::1": true, "fe80::1": true, "fc00::1": true,
		"::ffff:127.0.0.1": true, "255.255.255.255": true,
		"1.1.1.1": false, "8.8.8.8": false, "100.128.0.1": false, "2606:4700::1111": false,
		// IPv6 forms that carry an IPv4 address, here a public one
		"64:ff9b::101:101": true, "64:ff9b:1::101:101": true, "2002:101:101::1": true, "2001:0:101:101::1": true,
		"::1.1.1.1": true, "fec0::1": true,
		"fe80::1%eth0": true,
	})
}

func TestBlockedOwnNetworks(t *testing.T) {
	p := newPublicOnly(interfaces(t, "2a02:2f0e:1:2::5/128", "203.0.114.9/24"))
	checkBlocked(t, p, map[string]bool{
		"2a02:2f0e:1:2:ffff::1": true, "203.0.114.200": true,
		"2a02:2f0e:1:3::1": false, "203.0.115.1": false,
	})
}

func TestBlockedWhenTheNetworksCannotBeRead(t *testing.T) {
	public, own := netip.MustParseAddr("1.1.1.1"), netip.MustParseAddr("203.0.114.200")
	list, failed := interfaces(t, "203.0.114.9/24"), true
	p := newPublicOnly(func() ([]net.Addr, error) {
		if failed {
			return nil, errors.New("no list")
		}
		return list()
	})
	now := time.Now()
	p.now = func() time.Time { return now }

	if !p.blocked(public) {
		t.Error("without any list: 1.1.1.1 is not blocked")
	}
	failed = false
	if p.blocked(public) || !p.blocked(own) {
		t.Error("with the list: want 1.1.1.1 allowed and 203.0.114.200 blocked")
	}
	failed = true
	now = now.Add(time.Minute)
	if p.blocked(public) || !p.blocked(own) {
		t.Error("after a failed read: want the old networks kept")
	}

	list, failed = interfaces(t, "1.1.1.9/24"), false
	if p.blocked(public) {
		t.Error("the list was read again within 10 s")
	}
	now = now.Add(11 * time.Second)
	if !p.blocked(public) || p.blocked(own) {
		t.Error("after 11 s: want the new networks")
	}
}

func TestLocalName(t *testing.T) {
	for host, want := range map[string]bool{
		"router": true, "router.": true, "LOCALHOST": true, "x.localhost": true, "printer.local": true,
		"printer.LOCAL.": true,
		"example.com":    false, "local.example.com": false, "127.0.0.1": false, "::1": false,
	} {
		t.Run(host, func(t *testing.T) {
			if got := localName(host); got != want {
				t.Errorf("localName(%q) = %v, want %v", host, got, want)
			}
		})
	}
}
