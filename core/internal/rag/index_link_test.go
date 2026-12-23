package rag

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/provider"
)

const (
	// reworded shares one word of its four with the boiler file: too few by keywords, enough with a cosine of 1.
	reworded = "The heating loses water daily."
	// verbatim is in the boiler file word by word: linked by keywords too.
	verbatim = "The garden shed needs fresh paint."
	// painted is the part of verbatim that is linked.
	painted = "garden shed needs fresh paint"
)

func (f *indexFixture) boiler(t *testing.T) Doc {
	t.Helper()
	return f.docOf(t, "a", "The heating unit drips. The garden shed needs fresh paint.")
}

// wantLinked compares the stretches of answer that got a link to a passage of file a.
func wantLinked(t *testing.T, answer string, links []Link, want ...string) {
	t.Helper()
	var got []string
	for _, l := range links {
		if l.DocID != "a" {
			t.Errorf("link to %q, want a", l.DocID)
		}
		got = append(got, answer[l.From:l.To]) // the tests' answers are ASCII
	}
	if !slices.Equal(got, want) {
		t.Fatalf("linked %q, want %q", got, want)
	}
}

type linkResult struct {
	links []Link
	err   error
}

// linking calls Link in the background.
func linking(ctx context.Context, x *Index, answer string, docs ...Doc) <-chan linkResult {
	out := make(chan linkResult, 1)
	go func() {
		links, err := x.Link(ctx, docs, "", answer)
		out <- linkResult{links, err}
	}()
	return out
}

// untilWaiting returns once a Wait is waiting.
func untilWaiting(t *testing.T, x *Index) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		x.mu.Lock()
		n := len(x.waiters)
		x.mu.Unlock()
		if n > 0 {
			return
		}
		if time.Now().After(deadline) {
			t.Fatal("Link did not wait for the index within 10 s")
		}
		time.Sleep(time.Millisecond)
	}
}

func TestIndexLinkByMeaning(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	t.Run("a reworded sentence is linked", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		a := f.boiler(t)
		f.indexed(t, x, a)
		links, err := x.Link(ctx, []Doc{a}, "", answer)
		if err != nil {
			t.Fatal(err)
		}
		wantLinked(t, answer, links, reworded, painted)
	})
	t.Run("without a model it is not, and nothing is embedded or queued", func(t *testing.T) {
		f := newIndexFixture(t)
		f.model.Store("")
		x := f.start(t, 0)
		a := f.boiler(t)
		links, err := x.Link(ctx, []Doc{a}, "", answer)
		if err != nil {
			t.Fatal(err)
		}
		wantLinked(t, answer, links, painted)
		f.wantUnused(t, x)
	})
	t.Run("nothing to link: nothing is embedded or queued", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		a := f.boiler(t)
		for _, c := range []struct {
			docs   []Doc
			answer string
		}{{[]Doc{a}, "Yes."}, {nil, answer}} {
			if links, err := x.Link(ctx, c.docs, "", c.answer); err != nil || len(links) != 0 {
				t.Fatalf("Link(%q) = %v, %v", c.answer, links, err)
			}
		}
		f.wantUnused(t, x)
	})
}

// wantUnused checks that no file was read, queued or embedded.
func (f *indexFixture) wantUnused(t *testing.T, x *Index) {
	t.Helper()
	x.mu.Lock()
	queued := len(x.queue)
	x.mu.Unlock()
	if calls, reads := f.callCount(), f.store.readsOf("a"); calls != 0 || reads != 0 || queued != 0 || len(f.events) != 0 {
		t.Fatalf("%d Embed calls, %d reads, %d queued files, %d events; want none", calls, reads, queued, len(f.events))
	}
}

func TestIndexLinkIndexesFirst(t *testing.T) {
	f := newIndexFixture(t)
	x := f.start(t, 0)
	a := f.boiler(t)
	texts := make([]string, 17)
	for i := range texts {
		texts[i] = fmt.Sprintf("The heating loses water on day%c.", 'a'+i)
	}
	answer := strings.Join(texts, "\n\n")
	links, err := x.Link(ctx, []Doc{a}, "", answer)
	if err != nil {
		t.Fatal(err)
	}
	wantLinked(t, answer, links, texts...)
	f.want(t, "a 0/1", "a 1/1")

	f.embed.mu.Lock()
	calls := f.embed.calls
	f.embed.mu.Unlock()
	if len(calls) != 3 || len(calls[0]) != 1 {
		t.Fatalf("%d Embed calls, want the file's and two for the sentences", len(calls))
	}
	if !slices.Equal(calls[1], texts[:16]) || !slices.Equal(calls[2], texts[16:]) {
		t.Fatalf("the sentences were sent as %q and %q", calls[1], calls[2])
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if len(x.held) != 0 {
		t.Fatalf("%d files still held in memory", len(x.held))
	}
}

func TestIndexLinkStopsWaiting(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	f := newIndexFixture(t)
	x := f.start(t, 0)
	x.c.LinkWait = 20 * time.Millisecond
	a := f.boiler(t)
	started, _, _ := f.blockCall(1)
	result := linking(ctx, x, answer, a)
	receive(t, started, "call")
	got := receive(t, result, "return of Link")
	if got.err != nil {
		t.Fatal(got.err)
	}
	wantLinked(t, answer, got.links, painted)
	if n := f.callCount(); n != 1 {
		t.Fatalf("%d Embed calls, want only the file's", n)
	}
}

func TestIndexLinkRefusedSentence(t *testing.T) {
	const refused = "The heating smells burnt lately."
	const answer = reworded + "\n\n" + refused + "\n\nThe heating makes noise nightly."
	f := newIndexFixture(t)
	f.embed.answer = func(_ context.Context, _ int, texts []string) ([][]float32, error) {
		if slices.Contains(texts, refused) {
			return nil, fmt.Errorf("too long: %w", provider.ErrEmbedRefused)
		}
		return threeFour(texts), nil
	}
	x := f.start(t, 0)
	a := f.boiler(t)
	links, err := x.Link(ctx, []Doc{a}, "", answer)
	if err != nil {
		t.Fatal(err)
	}
	wantLinked(t, answer, links, reworded, "The heating makes noise nightly.")
}

func TestIndexLinkFallsBackToKeywords(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	for name, fail := range map[string]func(f *indexFixture) error{
		"another error":     func(*indexFixture) error { return errors.New("server gone") },
		"the model changes": func(f *indexFixture) error { f.model.Store("m2"); return nil },
	} {
		t.Run(name, func(t *testing.T) {
			f := newIndexFixture(t)
			var log bytes.Buffer
			x := f.start(t, 0)
			x.c.Logger = slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelWarn}))
			a := f.boiler(t)
			f.indexed(t, x, a)
			f.embed.mu.Lock()
			f.embed.answer = func(_ context.Context, _ int, texts []string) ([][]float32, error) {
				return threeFour(texts), fail(f)
			}
			f.embed.mu.Unlock()
			links, err := x.Link(ctx, []Doc{a}, "", answer)
			if err != nil {
				t.Fatal(err)
			}
			wantLinked(t, answer, links, painted)
			if got := log.String(); strings.Count(got, "level=WARN") != 1 || strings.Contains(got, "heating") {
				t.Fatalf("logged %q, want one warning without the answer's text", got)
			}
		})
	}
}

func TestIndexLinkEnds(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	for _, c := range []struct {
		name      string
		call      int // the Embed call that blocks: 1 is the file's, 2 the sentences'
		end       func(x *Index, cancel context.CancelFunc)
		cancelled bool
	}{
		{"its ctx, during Wait", 1, func(_ *Index, cancel context.CancelFunc) { cancel() }, true},
		{"its ctx, during Embed", 2, func(_ *Index, cancel context.CancelFunc) { cancel() }, true},
		{"Close, during Wait", 1, func(x *Index, _ context.CancelFunc) { x.Close() }, false},
		{"Close, during Embed", 2, func(x *Index, _ context.CancelFunc) { x.Close() }, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newIndexFixture(t)
			started, _, _ := f.blockCall(c.call)
			var log bytes.Buffer
			x := f.start(t, 0)
			x.c.Logger = slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelWarn}))
			linkCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			result := linking(linkCtx, x, answer, f.boiler(t))
			receive(t, started, "call")
			if c.call == 1 {
				untilWaiting(t, x)
			}
			c.end(x, cancel)
			got := receive(t, result, "return of Link")
			if c.cancelled {
				if !errors.Is(got.err, context.Canceled) || got.links != nil {
					t.Fatalf("Link = %v, %v; want its ctx's error", got.links, got.err)
				}
			} else if got.err != nil {
				t.Fatal(got.err)
			}
			x.Close() // so nothing writes the log any more
			if log.Len() != 0 {
				t.Fatalf("logged %q, want nothing", log.String())
			}
		})
	}
}
