package catalog

import (
	"context"
	"crypto/ed25519"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/host"
)

// PublishedURL is the signed list core may update to (decision 100); its signature is the same URL + ".sig".
const PublishedURL = "https://raw.githubusercontent.com/countingticks/openvatra/main/catalog/catalog.json"

// ErrUnreachable is a refresh that got no usable answer: no connection, a status other than 200, or a file too big.
var ErrUnreachable = errors.New("catalog: list unreachable")

const (
	maxList    = 1 << 20 // the built-in list is a few KiB; a bigger answer is not ours
	maxSig     = 1 << 10
	autoEvery  = 24 * time.Hour
	fetchWait  = 20 * time.Second
	storedList = "catalog.json"
	sigSuffix  = ".sig"
)

// SettingsID is the config section of catalog refreshes.
const SettingsID = "catalog"

// CatalogSettings is the "catalog" config section.
type CatalogSettings struct {
	AutoRefresh bool `json:"autoRefresh" doc:"check once a day for a newer signed list"`
}

// DefaultSettings is off: core reaches the repo only when the user asks or turns this on.
func DefaultSettings() CatalogSettings { return CatalogSettings{AutoRefresh: false} }

// Validate accepts every value: the one field is a switch.
func (CatalogSettings) Validate() error { return nil }

// RefresherConfig is what a Refresher reads and writes.
type RefresherConfig struct {
	Catalog  *Catalog
	Dir      string            // the data folder: <Dir>/catalog.json and <Dir>/catalog.json.sig
	URL      string            // "" = PublishedURL; the signature is URL + ".sig"
	Key      ed25519.PublicKey // nil = PublicKey
	Version  string            // core's version, for the User-Agent
	Busy     func() []string   // ids with a download queued, running or paused; nil = none
	Client   *http.Client      // nil = a client with a 20 s timeout
	OnUpdate func(version int) // after a refresh replaced the list; nil = none
	Logger   *slog.Logger      // nil = discard
}

// RefreshResult is the answer of POST /api/catalog/refresh.
type RefreshResult struct {
	Updated bool `json:"updated"`
	Version int  `json:"version" doc:"the list in use after the check"`
}

// Refresher replaces the catalog with a newer signed list, fetched or stored.
type Refresher struct {
	c  RefresherConfig
	mu sync.Mutex // one refresh at a time
}

// NewRefresher fills c's defaults.
func NewRefresher(c RefresherConfig) *Refresher {
	if c.URL == "" {
		c.URL = PublishedURL
	}
	if c.Key == nil {
		c.Key = PublicKey
	}
	if c.Busy == nil {
		c.Busy = func() []string { return nil }
	}
	if c.Client == nil {
		c.Client = &http.Client{Timeout: fetchWait}
	}
	if c.OnUpdate == nil {
		c.OnUpdate = func(int) {}
	}
	if c.Logger == nil {
		c.Logger = slog.New(slog.DiscardHandler)
	}
	return &Refresher{c: c}
}

func (r *Refresher) listPath() string { return filepath.Join(r.c.Dir, storedList) }

// LoadStored uses the list a past refresh kept, when it still checks and is newer than the one in use (decision 105).
// Nothing is downloading yet at start, so nothing is merged. The files are never deleted.
func (r *Refresher) LoadStored() {
	list, err := os.ReadFile(r.listPath())
	if err != nil {
		return
	}
	sig, err := os.ReadFile(r.listPath() + sigSuffix)
	if err != nil {
		return
	}
	s, err := ParseSigned(list, sig, r.c.Key)
	if err != nil {
		r.c.Logger.Warn("stored catalog ignored", "err", err)
		return
	}
	if s.Version <= r.c.Catalog.Version() {
		return
	}
	r.c.Catalog.Replace(s.Entries, s.Version)
}

// Refresh fetches the published list and uses it when it checks and is newer. Every failure is logged here.
func (r *Refresher) Refresh(ctx context.Context) (RefreshResult, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	list, err := r.get(ctx, r.c.URL, maxList)
	if err != nil {
		r.c.Logger.Warn("catalog refresh failed", "err", err)
		return RefreshResult{}, err
	}
	sig, err := r.get(ctx, r.c.URL+sigSuffix, maxSig)
	if err != nil {
		r.c.Logger.Warn("catalog refresh failed", "err", err)
		return RefreshResult{}, err
	}
	s, err := ParseSigned(list, sig, r.c.Key)
	if err != nil {
		r.c.Logger.Warn("catalog refresh refused", "err", err)
		return RefreshResult{}, err
	}
	current := r.c.Catalog.Version()
	if s.Version <= current {
		return RefreshResult{Updated: false, Version: current}, nil
	}

	merged := keepBusy(s.Entries, r.c.Catalog.Entries(), r.c.Busy())
	// Kept so the next start uses it too; a failed write only costs that, so the new list is used anyway.
	if err := host.WritePrivate(r.listPath(), list); err != nil {
		r.c.Logger.Warn("could not keep the new catalog", "err", err)
	} else if err := host.WritePrivate(r.listPath()+sigSuffix, sig); err != nil {
		r.c.Logger.Warn("could not keep the new catalog", "err", err)
	}
	r.c.Catalog.Replace(merged, s.Version)
	r.c.Logger.Info("catalog updated", "from", current, "to", s.Version)
	r.c.OnUpdate(s.Version)
	return RefreshResult{Updated: true, Version: s.Version}, nil
}

// keepBusy is next with the current entry of every busy id, so a download that is queued, running or paused keeps the
// files and revision it started with (decision 105): it replaces next's entry of that id, or joins the end.
func keepBusy(next, current []Entry, busy []string) []Entry {
	out := slices.Clone(next)
	for _, id := range busy {
		i := slices.IndexFunc(current, func(e Entry) bool { return e.ID == id })
		if i < 0 {
			continue
		}
		if j := slices.IndexFunc(out, func(e Entry) bool { return e.ID == id }); j >= 0 {
			out[j] = current[i]
		} else {
			out = append(out, current[i])
		}
	}
	return out
}

// get is url's body, at most limit bytes; anything else is ErrUnreachable.
func (r *Refresher) get(ctx context.Context, url string, limit int64) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	req.Header.Set("User-Agent", "OpenVatra/"+r.c.Version)
	resp, err := r.c.Client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: %s answered %d", ErrUnreachable, url, resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	if int64(len(body)) > limit {
		return nil, fmt.Errorf("%w: %s is over %d bytes", ErrUnreachable, url, limit)
	}
	return body, nil
}

// Auto refreshes on a tick when on() and the last attempt is at least a day older than this tick, or there was none
// (decision 104). It returns when ctx ends.
func (r *Refresher) Auto(ctx context.Context, on func() bool, ticks <-chan time.Time) {
	var last time.Time
	tried := false
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticks:
			if !on() || (tried && now.Sub(last) < autoEvery) {
				continue
			}
			tried, last = true, now
			_, _ = r.Refresh(ctx) // logged by Refresh
		}
	}
}
