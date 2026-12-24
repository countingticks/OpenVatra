package web

import (
	"net"
	"net/netip"
	"strings"
	"sync"
	"syscall"
	"time"
)

// networksMaxAge is how long the list of this PC's networks is used before it is read again: a Wi-Fi or VPN joined
// meanwhile counts soon after.
const networksMaxAge = 10 * time.Second

var nonPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"), // CGNAT
	netip.MustParsePrefix("240.0.0.0/4"),   // reserved, and the broadcast address
	// IPv6 forms that carry an IPv4 address, refused whole: the one inside could be local.
	netip.MustParsePrefix("::/96"),          // IPv4-compatible
	netip.MustParsePrefix("64:ff9b::/96"),   // NAT64
	netip.MustParsePrefix("64:ff9b:1::/48"), // NAT64 inside a network
	netip.MustParsePrefix("2002::/16"),      // 6to4
	netip.MustParsePrefix("2001::/32"),      // Teredo
	netip.MustParsePrefix("fec0::/10"),      // site-local, deprecated
}

// publicOnly decides which addresses may be reached. Its zero value is not ready: use newPublicOnly.
type publicOnly struct {
	networks func() ([]net.Addr, error)
	now      func() time.Time

	mu     sync.Mutex // held while the list is read, so others wait for that read instead of using an old list
	own    []netip.Prefix
	loaded bool
	readAt time.Time // of the last read, failed ones included
}

// newPublicOnly takes what lists this PC's own networks; nil = net.InterfaceAddrs.
func newPublicOnly(networks func() ([]net.Addr, error)) *publicOnly {
	if networks == nil {
		networks = net.InterfaceAddrs
	}
	return &publicOnly{networks: networks, now: time.Now}
}

// blocked reports whether a is an address that must not be reached: anything not on the public internet, and
// anything in a network this PC is on, public or not.
func (p *publicOnly) blocked(a netip.Addr) bool {
	if !a.IsValid() {
		return true
	}
	a = a.WithZone("").Unmap() // a Prefix contains no address with a zone
	if a.IsLoopback() || a.IsPrivate() || a.IsLinkLocalUnicast() || a.IsLinkLocalMulticast() ||
		a.IsInterfaceLocalMulticast() || a.IsMulticast() || a.IsUnspecified() || within(nonPublic, a) {
		return true
	}
	own, ok := p.ownNetworks()
	return !ok || within(own, a)
}

// control is a net.Dialer's Control: ErrBlocked for an address that is not public.
func (p *publicOnly) control(_, address string, _ syscall.RawConn) error {
	ap, err := netip.ParseAddrPort(address)
	if err != nil || p.blocked(ap.Addr()) {
		return ErrBlocked
	}
	return nil
}

// ownNetworks is the networks this PC is on; false while none could be read yet. A failed read keeps the last list.
func (p *publicOnly) ownNetworks() ([]netip.Prefix, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.loaded && p.now().Sub(p.readAt) <= networksMaxAge {
		return p.own, true
	}
	addrs, err := p.networks()
	p.readAt = p.now()
	if err == nil {
		p.own, p.loaded = prefixes(addrs), true
	}
	return p.own, p.loaded
}

// prefixes turns interface addresses into their networks. Windows can report a /128 for an IPv6 address, so its
// network is at least the /64 around it.
func prefixes(addrs []net.Addr) []netip.Prefix {
	var out []netip.Prefix
	for _, addr := range addrs {
		n, ok := addr.(*net.IPNet)
		if !ok {
			continue
		}
		a, ok := netip.AddrFromSlice(n.IP)
		if !ok {
			continue
		}
		a = a.Unmap()
		bits, size := n.Mask.Size()
		if a.Is4() && size == 128 {
			bits -= 96
		}
		if a.Is6() {
			bits = min(bits, 64)
		}
		if p, err := a.Prefix(bits); err == nil {
			out = append(out, p)
		}
	}
	return out
}

func within(networks []netip.Prefix, a netip.Addr) bool {
	for _, n := range networks {
		if n.Contains(a) {
			return true
		}
	}
	return false
}

// localName reports names that are never looked up: without a dot, localhost, and those under .localhost and .local.
// An IP literal is not a name: blocked judges it.
func localName(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if _, err := netip.ParseAddr(host); err == nil {
		return false
	}
	return !strings.Contains(host, ".") || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local")
}
