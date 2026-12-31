package rag

import (
	"context"
	"errors"
	"fmt"
	"math"
	"reflect"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/store"
	"github.com/countingticks/openvatra/core/internal/store/storetest"
)

var ctx = context.Background()

// fakeEmbedder records its calls. answer, when set, gets the call's number from 1 and says what it returns.
type fakeEmbedder struct {
	mu     sync.Mutex
	calls  [][]string
	answer func(ctx context.Context, call int, texts []string) ([][]float32, error)
}

func (e *fakeEmbedder) Embed(ctx context.Context, _ string, texts []string) ([][]float32, error) {
	e.mu.Lock()
	e.calls = append(e.calls, slices.Clone(texts))
	call, answer := len(e.calls), e.answer
	e.mu.Unlock()
	if answer != nil {
		return answer(ctx, call, texts)
	}
	return threeFour(texts), nil
}

// threeFour is a vector of length 5 per text.
func threeFour(texts []string) [][]float32 {
	out := make([][]float32, len(texts))
	for i := range out {
		out[i] = []float32{3, 4}
	}
	return out
}

// sizes is how many passages of doc id each call carried, calls without any left out.
func (e *fakeEmbedder) sizes(id string) []int {
	e.mu.Lock()
	defer e.mu.Unlock()
	var out []int
	for _, texts := range e.calls {
		n := 0
		for _, text := range texts {
			if strings.Contains(text, id+" passage ") {
				n++
			}
		}
		if n > 0 {
			out = append(out, n)
		}
	}
	return out
}

// countingStore is a real store that counts the reads of each file's vectors.
type countingStore struct {
	*store.Store
	mu    sync.Mutex
	reads map[string]int
}

func (s *countingStore) RagVectors(ctx context.Context, id, model string, split int) ([]store.RagVector, error) {
	s.mu.Lock()
	s.reads[id]++
	s.mu.Unlock()
	return s.Store.RagVectors(ctx, id, model, split)
}

func (s *countingStore) readsOf(id string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.reads[id]
}

type indexFixture struct {
	store  *countingStore
	embed  *fakeEmbedder
	model  atomic.Value // string
	events chan event.AttachmentIndexing
}

func newIndexFixture(t *testing.T) *indexFixture {
	t.Helper()
	st, err := store.Open(storetest.Dir(t), event.NewBus(16))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	f := &indexFixture{store: &countingStore{Store: st, reads: map[string]int{}}, embed: &fakeEmbedder{},
		events: make(chan event.AttachmentIndexing, 1000)}
	f.model.Store("m1")
	return f
}

// start is an Index over the fixture; the test's end closes it, before the store.
func (f *indexFixture) start(t *testing.T, maxBytes int64) *Index {
	t.Helper()
	x := NewIndex(IndexConfig{Embed: f.embed, Model: func() string { return f.model.Load().(string) }, Store: f.store,
		Publish: func(e event.AttachmentIndexing) { f.events <- e }, MaxBytes: maxBytes})
	t.Cleanup(x.Close)
	return x
}

// doc is a file of n passages, with its attachment row.
func (f *indexFixture) doc(t *testing.T, id string, n int) Doc {
	t.Helper()
	lines := make([]string, n)
	for i := range lines {
		lines[i] = fmt.Sprintf("%s passage %d.", id, i)
	}
	return f.docOf(t, id, lines...)
}

// docOf is a file with one passage per line, each starting with its line, with its attachment row.
func (f *indexFixture) docOf(t *testing.T, id string, lines ...string) Doc {
	t.Helper()
	for i := range lines {
		lines[i] += strings.Repeat(" lorem ipsum", 75)
	}
	d := Doc{ID: id, Name: id + ".txt", Text: strings.Join(lines, "\n")}
	if got := len(split(0, d)); got != len(lines) {
		t.Fatalf("%s has %d passages, want %d", id, got, len(lines))
	}
	if err := f.store.InsertAttachment(ctx, store.AttachmentRow{ID: id, Kind: "text", Name: d.Name, Mime: "text/plain",
		CreatedAt: 1}); err != nil {
		t.Fatal(err)
	}
	return d
}

// want reads the next events, each written "<id> <done>/<total>", with " failed" when it is.
func (f *indexFixture) want(t *testing.T, events ...string) {
	t.Helper()
	for _, want := range events {
		e := receive(t, f.events, "event "+want)
		got := fmt.Sprintf("%s %d/%d", e.ID, e.Done, e.Total)
		if e.Failed {
			got += " failed"
		}
		if got != want {
			t.Fatalf("event %q, want %q", got, want)
		}
	}
}

func receive[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(10 * time.Second):
		t.Fatalf("no %s within 10 s", what)
		panic("unreachable")
	}
}

func (f *indexFixture) rows(t *testing.T, id, model string) []store.RagVector {
	t.Helper()
	rows, err := f.store.Store.RagVectors(ctx, id, model, splitVersion)
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func (f *indexFixture) wantSizes(t *testing.T, id string, want ...int) {
	t.Helper()
	if got := f.embed.sizes(id); !slices.Equal(got, want) {
		t.Fatalf("calls for %s carried %v passages, want %v", id, got, want)
	}
}

// blockCall makes call number n signal started and wait for release or the end of its ctx, which it reports on ended.
func (f *indexFixture) blockCall(n int) (started, release, ended chan struct{}) {
	started, release, ended = make(chan struct{}, 1), make(chan struct{}), make(chan struct{}, 1)
	f.embed.answer = func(ctx context.Context, call int, texts []string) ([][]float32, error) {
		if call == n {
			started <- struct{}{}
			select {
			case <-release:
			case <-ctx.Done():
				ended <- struct{}{}
			}
		}
		return threeFour(texts), nil // also after a cancel: the answer may already have been on its way
	}
	return started, release, ended
}

func TestIndexEmbedsInBatches(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	x.Ensure(f.doc(t, "a", 40))
	f.want(t, "a 0/40", "a 16/40", "a 32/40", "a 40/40")
	f.wantSizes(t, "a", 16, 16, 8)

	rows := f.rows(t, "a", "m1")
	if len(rows) != 40 {
		t.Fatalf("%d rows, want 40", len(rows))
	}
	for i, r := range rows {
		var sum float64
		for _, v := range r.Vector {
			sum += float64(v) * float64(v)
		}
		if r.Ord != i || math.Abs(math.Sqrt(sum)-1) > 1e-6 {
			t.Fatalf("row %d = %+v, want ord %d and length 1", i, r, i)
		}
	}
}

func TestIndexEnsuresAFileOnce(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a, b, last := f.doc(t, "a", 2), f.doc(t, "b", 2), f.doc(t, "last", 1)
	started, release, _ := f.blockCall(1)
	x.Ensure(a)
	receive(t, started, "call")
	x.Ensure(a) // being indexed
	x.Ensure(b)
	x.Ensure(b) // queued
	close(release)
	f.want(t, "a 0/2", "a 2/2", "b 0/2", "b 2/2")
	x.Ensure(a) // complete
	x.Ensure(last)
	f.want(t, "last 0/1", "last 1/1")
	f.wantSizes(t, "a", 2)
	f.wantSizes(t, "b", 2)
	if n := f.store.readsOf("a"); n != 1 {
		t.Fatalf("a was read %d times, want 1", n)
	}
}

func TestIndexGoesOnAfterARestart(t *testing.T) {
	f := newIndexFixture(t)
	a := f.doc(t, "a", 40)
	started, _, _ := f.blockCall(2)
	first := f.start(t, 0)
	first.Ensure(a)
	receive(t, started, "second call")
	first.Close()
	f.want(t, "a 0/40", "a 16/40")

	f.embed = &fakeEmbedder{}
	f.start(t, 0).Ensure(a)
	f.want(t, "a 16/40", "a 32/40", "a 40/40")
	f.wantSizes(t, "a", 16, 8)
	if n := len(f.rows(t, "a", "m1")); n != 40 {
		t.Fatalf("%d rows, want 40", n)
	}
}

func TestIndexWithoutAnEmbeddingModel(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a, b := f.doc(t, "a", 2), f.doc(t, "b", 1)
	f.model.Store("")
	x.Ensure(a)
	f.model.Store("m1")
	x.Ensure(b)
	f.want(t, "b 0/1", "b 1/1") // a, asked for first, had no event
	f.wantSizes(t, "a")
}

func TestIndexKeepsAnEmptyVectorForARefusedPassage(t *testing.T) {
	f := newIndexFixture(t)
	f.embed.answer = func(_ context.Context, _ int, texts []string) ([][]float32, error) {
		if slices.ContainsFunc(texts, func(s string) bool { return strings.Contains(s, "a passage 5.") }) {
			return nil, fmt.Errorf("too long: %w", provider.ErrEmbedRefused)
		}
		return threeFour(texts), nil
	}
	f.start(t, 0).Ensure(f.doc(t, "a", 20))
	f.want(t, "a 0/20", "a 16/20", "a 20/20")
	f.wantSizes(t, "a", append(append([]int{16}, slices.Repeat([]int{1}, 16)...), 4)...)
	rows := f.rows(t, "a", "m1")
	if len(rows) != 20 {
		t.Fatalf("%d rows, want 20", len(rows))
	}
	for _, r := range rows {
		if empty := len(r.Vector) == 0; empty != (r.Ord == 5) {
			t.Fatalf("row %d = %v", r.Ord, r.Vector)
		}
	}
}

func TestIndexStopsAFileOnAnError(t *testing.T) {
	f := newIndexFixture(t)
	f.embed.answer = func(_ context.Context, call int, texts []string) ([][]float32, error) {
		if call == 2 {
			return nil, errors.New("server gone")
		}
		return threeFour(texts), nil
	}
	x := f.start(t, 0)
	a := f.doc(t, "a", 40)
	x.Ensure(a)
	x.Ensure(f.doc(t, "b", 1))
	f.want(t, "a 0/40", "a 16/40", "a 16/40 failed", "b 0/1", "b 1/1")
	x.Ensure(a)
	f.want(t, "a 16/40", "a 32/40", "a 40/40")
	f.wantSizes(t, "a", 16, 16, 16, 8)
	if n := len(f.rows(t, "a", "m1")); n != 40 {
		t.Fatalf("%d rows, want 40", n)
	}
}

func TestIndexRemove(t *testing.T) {
	t.Run("the file being indexed", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		started, _, ended := f.blockCall(1)
		x.Ensure(f.doc(t, "a", 2))
		x.Ensure(f.doc(t, "b", 1))
		receive(t, started, "call")
		x.Remove([]string{"a"})
		receive(t, ended, "end of the call's ctx")
		f.want(t, "a 0/2", "b 0/1", "b 1/1")
		if rows := f.rows(t, "a", "m1"); len(rows) != 0 {
			t.Fatalf("rows = %v", rows)
		}
	})
	t.Run("a queued file", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		started, release, _ := f.blockCall(1)
		x.Ensure(f.doc(t, "a", 1))
		x.Ensure(f.doc(t, "b", 1))
		x.Ensure(f.doc(t, "c", 1))
		receive(t, started, "call")
		x.Remove([]string{"b"})
		close(release)
		f.want(t, "a 0/1", "a 1/1", "c 0/1", "c 1/1")
		f.wantSizes(t, "b")
	})
}

func wantWork(t *testing.T, x *Index, ids []string, want ...Work) {
	t.Helper()
	if got := x.Work(ids); !slices.Equal(got, want) {
		t.Fatalf("work of %v = %+v, want %+v", ids, got, want)
	}
}

// Work reads the worker's counts while it is busy. Index.mu covers both sides; the race detector, which would tell,
// isn't in CI.
func TestIndexWork(t *testing.T) {
	t.Run("one file is indexed and one waits", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		started, release, _ := f.blockCall(2)
		x.Ensure(f.doc(t, "a", 40))
		receive(t, started, "second call")
		x.Ensure(f.doc(t, "b", 1))
		ids := []string{"b", "unknown", "a"}
		wantWork(t, x, ids, Work{State: "waiting"}, Work{}, Work{State: "indexing", Done: 16, Total: 40})

		f.model.Store("")
		wantWork(t, x, ids, Work{}, Work{}, Work{})
		f.model.Store("m1")

		x.Remove([]string{"b"})
		wantWork(t, x, []string{"b"}, Work{})
		close(release)
		f.want(t, "a 0/40", "a 16/40", "a 32/40", "a 40/40")
		wantWork(t, x, []string{"a"}, Work{})
	})

	t.Run("a removed file is not indexing", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		started, _, _ := f.blockCall(1)
		x.Ensure(f.doc(t, "a", 1))
		receive(t, started, "call")
		x.Remove([]string{"a"})
		wantWork(t, x, []string{"a"}, Work{})
	})

	t.Run("a file has failed until it is queued again or removed", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		held, release := make(chan struct{}, 1), make(chan struct{})
		f.embed.answer = func(ctx context.Context, call int, texts []string) ([][]float32, error) {
			switch call {
			case 1, 2:
				return nil, errors.New("server gone")
			case 3:
				held <- struct{}{}
				select {
				case <-release:
				case <-ctx.Done():
				}
			}
			return threeFour(texts), nil
		}
		a := f.doc(t, "a", 1)
		x.Ensure(a)
		x.Ensure(f.doc(t, "b", 1))
		f.want(t, "a 0/1", "a 0/1 failed", "b 0/1", "b 0/1 failed")
		ids := []string{"a", "b"}
		wantWork(t, x, ids, Work{State: "failed"}, Work{State: "failed"})
		x.Remove([]string{"b"})
		wantWork(t, x, ids, Work{State: "failed"}, Work{})

		x.Ensure(f.doc(t, "c", 1)) // keeps the worker busy, so a waits
		receive(t, held, "third call")
		x.Ensure(a)
		wantWork(t, x, ids, Work{State: "waiting"}, Work{})
		close(release)
		f.want(t, "c 0/1", "c 1/1", "a 0/1", "a 1/1")
		wantWork(t, x, ids, Work{}, Work{})
	})
}

func TestIndexOfADeletedAttachment(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	started, release, _ := f.blockCall(1)
	x.Ensure(f.doc(t, "a", 2))
	x.Ensure(f.doc(t, "b", 1))
	receive(t, started, "call")
	if err := f.store.DeleteAttachments(ctx, []string{"a"}); err != nil {
		t.Fatal(err)
	}
	close(release)
	f.want(t, "a 0/2", "b 0/1", "b 1/1")
	if rows := f.rows(t, "a", "m1"); len(rows) != 0 {
		t.Fatalf("rows = %v", rows)
	}
}

func TestIndexWithAnotherModel(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a := f.doc(t, "a", 2)
	x.Ensure(a)
	f.want(t, "a 0/2", "a 2/2")
	f.model.Store("m2")
	x.Ensure(a)
	f.want(t, "a 0/2", "a 2/2")
	f.wantSizes(t, "a", 2, 2)
	if old, now := len(f.rows(t, "a", "m1")), len(f.rows(t, "a", "m2")); old != 0 || now != 2 {
		t.Fatalf("%d rows of m1 and %d of m2, want 0 and 2", old, now)
	}
}

// The provider embeds with the model that serves at the call, so a batch that ran across a change is not the first
// model's.
func TestIndexDropsABatchWhenTheModelChanges(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	started, release, _ := f.blockCall(2)
	a := f.doc(t, "a", 20)
	x.Ensure(a)
	receive(t, started, "second call")
	f.model.Store("m2")
	close(release)
	f.want(t, "a 0/20", "a 16/20", "a 16/20 failed")
	if n := len(f.rows(t, "a", "m1")); n != 16 {
		t.Fatalf("%d rows of m1, want 16", n)
	}
	x.Ensure(a)
	f.want(t, "a 0/20", "a 16/20", "a 20/20")
	if old, now := len(f.rows(t, "a", "m1")), len(f.rows(t, "a", "m2")); old != 0 || now != 20 {
		t.Fatalf("%d rows of m1 and %d of m2, want 0 and 20", old, now)
	}
}

func TestIndexReadsAFileThatLeftMemoryFromTheStore(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 16) // two vectors of two numbers: one file
	a := f.doc(t, "a", 2)
	x.Ensure(a)
	x.Ensure(f.doc(t, "b", 2))
	f.want(t, "a 0/2", "a 2/2", "b 0/2", "b 2/2")
	x.Ensure(a)
	x.Ensure(f.doc(t, "last", 1))
	f.want(t, "last 0/1", "last 1/1")
	f.wantSizes(t, "a", 2)
	if n := f.store.readsOf("a"); n != 2 {
		t.Fatalf("a was read %d times, want 2: it should have left memory", n)
	}
}

func TestIndexCopy(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a := f.doc(t, "a", 2)
	x.Ensure(a)
	f.want(t, "a 0/2", "a 2/2")
	f.doc(t, "copy", 1)
	if err := x.Copy(ctx, map[string]string{"a": "copy"}); err != nil {
		t.Fatal(err)
	}
	x.Ensure(Doc{ID: "copy", Name: a.Name, Text: a.Text})
	x.Ensure(f.doc(t, "last", 1))
	f.want(t, "last 0/1", "last 1/1")
	f.wantSizes(t, "a", 2)
	if n := len(f.rows(t, "copy", "m1")); n != 2 {
		t.Fatalf("the copy has %d rows, want 2", n)
	}
}

// waiting calls Wait for docs in the background and returns once it waits; the channel closes when Wait returns.
func waiting(t *testing.T, x *Index, ctx context.Context, docs ...Doc) <-chan struct{} {
	t.Helper()
	returned := make(chan struct{})
	go func() {
		x.Wait(ctx, docs)
		close(returned)
	}()
	deadline := time.Now().Add(10 * time.Second)
	for {
		x.mu.Lock()
		n := len(x.waiters)
		x.mu.Unlock()
		if n == 1 {
			return returned
		}
		if time.Now().After(deadline) {
			t.Fatal("Wait did not start waiting within 10 s")
		}
		time.Sleep(time.Millisecond)
	}
}

func stillWaiting(t *testing.T, returned <-chan struct{}) {
	t.Helper()
	select {
	case <-returned:
		t.Fatal("Wait returned too early")
	default:
	}
}

func TestIndexPending(t *testing.T) {
	t.Run("files complete in the store are read into memory, over the limit too", func(t *testing.T) {
		f := newIndexFixture(t)
		docs := []Doc{f.doc(t, "a", 2), f.doc(t, "b", 2)}
		first := f.start(t, 0)
		for _, d := range docs {
			f.indexed(t, first, d)
		}
		first.Close()

		f.embed = &fakeEmbedder{}
		x := f.start(t, 16) // two vectors of two numbers: one of the files
		if x.Pending(ctx, docs) {
			t.Fatal("pending, want the vectors of the store")
		}
		if n := f.callCount(); n != 0 {
			t.Fatalf("%d Embed calls, want none", n)
		}
		// No passage has the word, and the fake gives every text the same vector.
		if got, want := ranked(x.Rank(ctx, docs, "boiler")), "a0* a1* b0* b1*"; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("a file that is not indexed is waited for until its last event", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		a := f.doc(t, "a", 2)
		started, release, _ := f.blockCall(1)
		if !x.Pending(ctx, []Doc{a}) {
			t.Fatal("not pending")
		}
		receive(t, started, "call")
		returned := waiting(t, x, ctx, a)
		stillWaiting(t, returned)
		close(release)
		receive(t, returned, "return of Wait")
		if n := len(f.events); n != 2 {
			t.Fatalf("%d events when Wait returned, want 2", n)
		}
		f.want(t, "a 0/2", "a 2/2")
		if x.Pending(ctx, []Doc{a}) {
			t.Fatal("still pending")
		}
	})

	t.Run("a file that failed is over, and pending again", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		a := f.doc(t, "a", 2)
		started, release := make(chan struct{}, 1), make(chan struct{})
		f.embed.answer = func(_ context.Context, call int, texts []string) ([][]float32, error) {
			if call > 1 {
				return threeFour(texts), nil
			}
			started <- struct{}{}
			<-release
			return nil, errors.New("server gone")
		}
		if !x.Pending(ctx, []Doc{a}) {
			t.Fatal("not pending")
		}
		receive(t, started, "call")
		returned := waiting(t, x, ctx, a)
		stillWaiting(t, returned)
		close(release)
		receive(t, returned, "return of Wait")
		f.want(t, "a 0/2", "a 0/2 failed")
		if !x.Pending(ctx, []Doc{a}) {
			t.Fatal("not pending after the failure")
		}
		f.want(t, "a 0/2", "a 2/2")
	})
}

func TestIndexRankRelated(t *testing.T) {
	const query = "boiler serial?"
	none := []float32{0, 0} // kept as an empty vector
	vectors := map[string][]float32{
		query: {1, 0}, "at the limit": at(0.45), "just under it": at(0.44), "boiler serial close": at(0.35),
		"boiler serial far": at(0.34), "boiler serial no vector": none, "one boiler no vector": none,
	}
	lines := []string{"at the limit", "just under it", "boiler serial close", "boiler serial far", "boiler serial no vector",
		"one boiler no vector"}
	matching := func(ps []Passage) string {
		var ords []string
		for _, p := range ps {
			if p.Match {
				ords = append(ords, fmt.Sprint(p.Ord))
			}
		}
		slices.Sort(ords)
		return strings.Join(ords, " ")
	}

	t.Run("by the cosine, or by the words and a lower one", func(t *testing.T) {
		f := newIndexFixture(t)
		f.meanings(vectors)
		x := f.start(t, 0)
		docs := []Doc{f.docOf(t, "a", slices.Clone(lines)...)}
		f.indexed(t, x, docs[0])

		related := x.RankRelated(ctx, docs, query)
		if got, want := matching(related), "0 2 4"; got != want {
			t.Errorf("related: %q match, want %q", got, want)
		}
		rank := x.Rank(ctx, docs, query)
		if got, want := matching(rank), "0 2 3 4"; got != want {
			t.Errorf("Rank: %q match, want %q", got, want)
		}
		unmarked := func(ps []Passage) string { return strings.ReplaceAll(ranked(ps), "*", "") }
		if got, want := unmarked(related), unmarked(rank); got != want {
			t.Errorf("order %q, want Rank's %q", got, want)
		}
	})

	t.Run("one word of a one-word query needs the lower cosine", func(t *testing.T) {
		f := newIndexFixture(t)
		f.meanings(map[string][]float32{"boiler?": {1, 0}, "boiler close": at(0.35), "boiler far": at(0.34), "boiler no vector": none})
		x := f.start(t, 0)
		a := f.docOf(t, "a", "boiler close", "boiler far", "boiler no vector")
		f.indexed(t, x, a)
		if got := matching(x.RankRelated(ctx, []Doc{a}, "boiler?")); got != "0" {
			t.Fatalf("%q match, want only 0", got)
		}
	})

	t.Run("nothing close enough: no fallback to the closest", func(t *testing.T) {
		f := newIndexFixture(t)
		f.meanings(map[string][]float32{query: {1, 0}, "garden": at(0.44), "cellar": at(0.4)})
		x := f.start(t, 0)
		docs := []Doc{f.docOf(t, "a", "garden", "cellar")}
		f.indexed(t, x, docs[0])
		if got, want := ranked(x.RankRelated(ctx, docs, query)), "a0 a1"; got != want {
			t.Errorf("got %q, want %q", got, want)
		}
		if got, want := ranked(x.Rank(ctx, docs, query)), "a0* a1*"; got != want {
			t.Errorf("Rank: got %q, want %q", got, want)
		}
	})

	t.Run("without a query vector it is the ranking by words", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		docs := []Doc{f.docOf(t, "a", "garden", "the boiler is old", "the boiler has a serial number")}
		f.indexed(t, x, docs[0])
		f.embed.mu.Lock()
		f.embed.answer = func(context.Context, int, []string) ([][]float32, error) { return nil, errors.New("server gone") }
		f.embed.mu.Unlock()
		if got, want := x.RankRelated(ctx, docs, query), RankRelated(docs, query); !reflect.DeepEqual(got, want) || matching(got) != "2" {
			t.Fatalf("got %q, want %q", ranked(got), ranked(want))
		}
	})
}

// A restarted core has forgotten its queue: only the next message can queue what misses vectors.
func TestIndexAfterARestartIsFilledByPending(t *testing.T) {
	f := newIndexFixture(t)
	docs := []Doc{f.docOf(t, "a", "heating unit")}
	started, _, _ := f.blockCall(1)
	first := f.start(t, 0)
	first.Ensure(docs[0])
	receive(t, started, "call")
	first.Close()
	f.want(t, "a 0/1")

	f.embed = &fakeEmbedder{}
	f.meanings(map[string][]float32{"boiler?": {1, 0}, "heating unit": at(0.9)})
	x := f.start(t, 0)
	if !x.Pending(ctx, docs) {
		t.Fatal("not pending")
	}
	f.want(t, "a 0/1", "a 1/1")
	if got := ranked(x.RankRelated(ctx, docs, "boiler?")); got != "a0*" {
		t.Fatalf("got %q, want a match by the new vector", got)
	}
}

func TestIndexWaitEnds(t *testing.T) {
	for name, end := range map[string]func(x *Index, cancel context.CancelFunc){
		"with its ctx": func(_ *Index, cancel context.CancelFunc) { cancel() },
		"after Remove": func(x *Index, _ context.CancelFunc) { x.Remove([]string{"a"}) },
		"after Close":  func(x *Index, _ context.CancelFunc) { x.Close() },
	} {
		t.Run(name, func(t *testing.T) {
			f := newIndexFixture(t)
			x := f.start(t, 0)
			a := f.doc(t, "a", 2)
			started, _, _ := f.blockCall(1)
			if !x.Pending(ctx, []Doc{a}) {
				t.Fatal("not pending")
			}
			receive(t, started, "call")
			waitCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			returned := waiting(t, x, waitCtx, a)
			stillWaiting(t, returned)
			end(x, cancel)
			receive(t, returned, "return of Wait")
		})
	}
}

func TestIndexWaitMovesItsFileToTheFront(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a, b, c := f.doc(t, "a", 1), f.doc(t, "b", 1), f.doc(t, "c", 1)
	started, release, _ := f.blockCall(1)
	x.Ensure(a)
	receive(t, started, "call")
	if !x.Pending(ctx, []Doc{b, c}) {
		t.Fatal("not pending")
	}
	returned := waiting(t, x, ctx, c)
	close(release)
	f.want(t, "a 0/1", "a 1/1", "c 0/1", "c 1/1", "b 0/1", "b 1/1")
	receive(t, returned, "return of Wait")
}

func TestIndexClose(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	started, _, _ := f.blockCall(1)
	x.Ensure(f.doc(t, "a", 2))
	receive(t, started, "call")
	closed := make(chan struct{})
	go func() {
		x.Close()
		close(closed)
	}()
	receive(t, closed, "return of Close")

	x.Ensure(f.doc(t, "b", 1))
	f.want(t, "a 0/2")
	if len(f.events) != 0 || len(f.rows(t, "a", "m1")) != 0 {
		t.Fatalf("%d events and %d rows after Close, want none", len(f.events), len(f.rows(t, "a", "m1")))
	}
	f.wantSizes(t, "b")
}
