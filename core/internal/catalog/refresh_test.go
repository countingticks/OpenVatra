package catalog

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// validEntry is an entry Parse accepts, with its id and revision chosen.
func validEntry(id, revision string) Entry {
	return Entry{ID: id, Name: id, Summary: "S.", Tags: []string{"chat"}, Licence: "MIT", Repo: "org/" + id,
		Revision: strings.Repeat(revision, 40), Files: []File{{Name: id + ".gguf", SizeBytes: 10, SHA256: goodSHA}},
		NeedsGB: 4, Rank: 1}
}

func signedList(t *testing.T, priv ed25519.PrivateKey, version int, entries ...Entry) (list, sig []byte) {
	t.Helper()
	list, err := json.Marshal(Signed{Version: version, Entries: entries})
	if err != nil {
		t.Fatal(err)
	}
	return list, Sign(priv, list)
}

// published serves a list and its signature as the repo does; a test may change any field before a request.
type published struct {
	srv        *httptest.Server
	mu         sync.Mutex
	list, sig  []byte
	listStatus int // 0 = 200
	sigStatus  int
	lists      atomic.Int32 // requests for the list
	agent      atomic.Value // string: the last User-Agent
}

func publish(t *testing.T, list, sig []byte) *published {
	t.Helper()
	p := &published{list: list, sig: sig}
	p.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p.agent.Store(r.Header.Get("User-Agent"))
		p.mu.Lock()
		body, status := p.list, p.listStatus
		if strings.HasSuffix(r.URL.Path, ".sig") {
			body, status = p.sig, p.sigStatus
		} else {
			p.lists.Add(1)
		}
		p.mu.Unlock()
		if status != 0 {
			http.Error(w, "no", status)
			return
		}
		_, _ = w.Write(body)
	}))
	t.Cleanup(p.srv.Close)
	return p
}

type refreshFixture struct {
	r       *Refresher
	cat     *Catalog
	dir     string
	updates []int
	busy    []string
}

func newRefresher(t *testing.T, p *published, key ed25519.PublicKey) *refreshFixture {
	t.Helper()
	f := &refreshFixture{cat: testCatalog(t.TempDir(), 100*gib, nil), dir: t.TempDir()}
	url := ""
	if p != nil {
		url = p.srv.URL + "/catalog/catalog.json"
	}
	f.r = NewRefresher(RefresherConfig{Catalog: f.cat, Dir: f.dir, URL: url, Key: key, Version: "1.2.3",
		Busy: func() []string { return f.busy }, OnUpdate: func(v int) { f.updates = append(f.updates, v) }})
	return f
}

// ids is "id@<revision's first letter>,…"; testCatalog's entries have no revision, so just "id".
func ids(entries []Entry) string {
	out := make([]string, len(entries))
	for i, e := range entries {
		out[i] = e.ID
		if e.Revision != "" {
			out[i] += "@" + e.Revision[:1]
		}
	}
	return strings.Join(out, ",")
}

// unchanged fails unless the catalog still holds testCatalog's list at BuiltinVersion.
func unchanged(t *testing.T, c *Catalog) {
	t.Helper()
	if c.Version() != BuiltinVersion || ids(c.Entries()) != "one,two" {
		t.Fatalf("list changed: version %d, entries %s", c.Version(), ids(c.Entries()))
	}
}

func (f *refreshFixture) stored(t *testing.T) (list, sig []byte, ok bool) {
	t.Helper()
	list, errList := os.ReadFile(filepath.Join(f.dir, "catalog.json"))
	sig, errSig := os.ReadFile(filepath.Join(f.dir, "catalog.json.sig"))
	return list, sig, errList == nil && errSig == nil
}

func TestRefreshUsesANewerList(t *testing.T) {
	pub, priv := testKey(t)
	const newer = BuiltinVersion + 1
	list, sig := signedList(t, priv, newer, validEntry("x", "a"), validEntry("y", "b"))
	p := publish(t, list, sig)
	f := newRefresher(t, p, pub)

	got, err := f.r.Refresh(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got != (RefreshResult{Updated: true, Version: newer}) {
		t.Fatalf("result %+v", got)
	}
	v := f.cat.View()
	if len(v.Entries) != 2 || v.Entries[0].ID != "x" || v.Entries[1].ID != "y" || f.cat.Version() != newer {
		t.Fatalf("view %v, version %d", v.Entries, f.cat.Version())
	}
	storedList, storedSig, ok := f.stored(t)
	if !ok || !bytes.Equal(storedList, list) || !bytes.Equal(storedSig, sig) {
		t.Fatalf("stored files differ from the served ones (both there: %v)", ok)
	}
	if len(f.updates) != 1 || f.updates[0] != newer {
		t.Fatalf("OnUpdate calls %v, want [%d]", f.updates, newer)
	}
	if agent, _ := p.agent.Load().(string); agent != "OpenVatra/1.2.3" {
		t.Fatalf("User-Agent %q", agent)
	}
}

func TestRefreshIgnoresAnOlderOrEqualList(t *testing.T) {
	pub, priv := testKey(t)
	for name, served := range map[string]int{"equal": 3, "older": 2} {
		t.Run(name, func(t *testing.T) {
			list, sig := signedList(t, priv, served, validEntry("x", "a"))
			f := newRefresher(t, publish(t, list, sig), pub)
			f.cat.Replace(f.cat.Entries(), 3)

			got, err := f.r.Refresh(context.Background())
			if err != nil || got != (RefreshResult{Updated: false, Version: 3}) {
				t.Fatalf("result %+v, %v", got, err)
			}
			if _, _, ok := f.stored(t); ok {
				t.Fatal("files written")
			}
			if len(f.updates) != 0 || ids(f.cat.Entries()) != "one,two" {
				t.Fatalf("OnUpdate %v, entries %s", f.updates, ids(f.cat.Entries()))
			}
		})
	}
}

func TestRefreshFailures(t *testing.T) {
	pub, priv := testKey(t)
	_, other := testKey(t)
	list, sig := signedList(t, priv, 2, validEntry("x", "a"))
	_, otherSig := signedList(t, other, 2, validEntry("x", "a"))

	tests := map[string]struct {
		change func(p *published)
		want   error
	}{
		"a signature from another key": {func(p *published) { p.sig = otherSig }, ErrBadSignature},
		"a 404 on the signature":       {func(p *published) { p.sigStatus = http.StatusNotFound }, ErrUnreachable},
		"a 500 on the list":            {func(p *published) { p.listStatus = http.StatusInternalServerError }, ErrUnreachable},
		"a 2 MiB list":                 {func(p *published) { p.list = bytes.Repeat([]byte(" "), 2<<20) }, ErrUnreachable},
		"the server closed":            {func(p *published) { p.srv.Close() }, ErrUnreachable},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			p := publish(t, list, sig)
			f := newRefresher(t, p, pub)
			tt.change(p)
			if _, err := f.r.Refresh(context.Background()); !errors.Is(err, tt.want) {
				t.Fatalf("err = %v, want %v", err, tt.want)
			}
			unchanged(t, f.cat)
			if len(f.updates) != 0 {
				t.Fatalf("OnUpdate %v", f.updates)
			}
		})
	}
}

func TestRefreshKeepsTheEntriesOfBusyDownloads(t *testing.T) {
	pub, priv := testKey(t)
	list, sig := signedList(t, priv, 2, validEntry("a", "b"), validEntry("b", "b"))
	f := newRefresher(t, publish(t, list, sig), pub)
	f.cat.Replace([]Entry{validEntry("a", "a"), validEntry("gone", "a")}, 1)
	f.busy = []string{"a", "gone"}

	if _, err := f.r.Refresh(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := ids(f.cat.Entries()); got != "a@a,b@b,gone@a" {
		t.Fatalf("entries %s, want the old a, b, gone", got)
	}
}

func TestLoadStored(t *testing.T) {
	pub, priv := testKey(t)
	_, other := testKey(t)
	store := func(t *testing.T, f *refreshFixture, list, sig []byte) {
		t.Helper()
		for name, data := range map[string][]byte{"catalog.json": list, "catalog.json.sig": sig} {
			if err := os.WriteFile(filepath.Join(f.dir, name), data, 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}

	t.Run("a valid newer list", func(t *testing.T) {
		f := newRefresher(t, nil, pub)
		list, sig := signedList(t, priv, 3, validEntry("x", "a"))
		store(t, f, list, sig)
		f.r.LoadStored()
		if f.cat.Version() != 3 || ids(f.cat.Entries()) != "x@a" {
			t.Fatalf("version %d, entries %s", f.cat.Version(), ids(f.cat.Entries()))
		}
	})
	t.Run("not newer", func(t *testing.T) {
		f := newRefresher(t, nil, pub)
		list, sig := signedList(t, priv, BuiltinVersion, validEntry("x", "a"))
		store(t, f, list, sig)
		f.r.LoadStored()
		unchanged(t, f.cat)
	})
	t.Run("signed by another key", func(t *testing.T) {
		f := newRefresher(t, nil, pub)
		list, sig := signedList(t, other, 3, validEntry("x", "a"))
		store(t, f, list, sig)
		f.r.LoadStored()
		unchanged(t, f.cat)
		if _, _, ok := f.stored(t); !ok {
			t.Fatal("the stored files were deleted")
		}
	})
	t.Run("no files", func(t *testing.T) {
		f := newRefresher(t, nil, pub)
		f.r.LoadStored()
		unchanged(t, f.cat)
	})
}

func TestAuto(t *testing.T) {
	pub, priv := testKey(t)
	list, sig := signedList(t, priv, 2, validEntry("x", "a"))
	start := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)

	// run sends the ticks, then one a minute after the last, which Auto skips: it is taken only once the refresh of
	// the one before ended, so cancelling then cannot cut a request short. Then it stops Auto and waits for it.
	run := func(t *testing.T, on bool, ticks ...time.Time) int32 {
		t.Helper()
		p := publish(t, list, sig)
		f := newRefresher(t, p, pub)
		var enabled atomic.Bool
		enabled.Store(on)
		ch := make(chan time.Time)
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan struct{})
		go func() {
			f.r.Auto(ctx, enabled.Load, ch)
			close(done)
		}()
		for _, tick := range append(ticks, ticks[len(ticks)-1].Add(time.Minute)) {
			ch <- tick
		}
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("Auto did not return after ctx ended")
		}
		return p.lists.Load()
	}

	if n := run(t, false, start, start.Add(24*time.Hour)); n != 0 {
		t.Fatalf("off: %d requests, want 0", n)
	}
	if n := run(t, true, start, start.Add(time.Hour), start.Add(24*time.Hour)); n != 2 {
		t.Fatalf("on: %d refreshes, want 2 (t and t+24h)", n)
	}
}
