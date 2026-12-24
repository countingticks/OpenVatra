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
)

func (f *indexFixture) boiler(t *testing.T) Doc {
	t.Helper()
	return f.docOf(t, "a", boilerLine)
}

const boilerLine = "The heating unit drips. The garden shed needs fresh paint."

// page is an Unstored doc with one passage per line, each starting with its line.
func page(lines ...string) Doc {
	padded := make([]string, len(lines))
	for i, l := range lines {
		padded[i] = l + strings.Repeat(" lorem ipsum", 75)
	}
	return Doc{ID: "web:1", Text: strings.Join(padded, "\n"), Unstored: true}
}

// wantLinkedTo compares the links, each written "<doc id> <stretch of answer>".
func wantLinkedTo(t *testing.T, answer string, links []Link, want ...string) {
	t.Helper()
	var got []string
	for _, l := range links {
		got = append(got, l.DocID+" "+answer[l.From:l.To]) // the tests' answers are ASCII
	}
	if !slices.Equal(got, want) {
		t.Fatalf("linked %q, want %q", got, want)
	}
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
		links, err := x.Link(ctx, docs, answer)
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
		links, err := x.Link(ctx, []Doc{a}, answer)
		if err != nil {
			t.Fatal(err)
		}
		wantLinked(t, answer, links, reworded, verbatim)
	})
	t.Run("without a model it is not, and nothing is embedded or queued", func(t *testing.T) {
		f := newIndexFixture(t)
		f.model.Store("")
		x := f.start(t, 0)
		a := f.boiler(t)
		links, err := x.Link(ctx, []Doc{a}, answer)
		if err != nil {
			t.Fatal(err)
		}
		wantLinked(t, answer, links, verbatim)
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
			if links, err := x.Link(ctx, c.docs, c.answer); err != nil || len(links) != 0 {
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
	links, err := x.Link(ctx, []Doc{a}, answer)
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
	wantLinked(t, answer, got.links, verbatim)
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
	links, err := x.Link(ctx, []Doc{a}, answer)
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
			links, err := x.Link(ctx, []Doc{a}, answer)
			if err != nil {
				t.Fatal(err)
			}
			wantLinked(t, answer, links, verbatim)
			if got := log.String(); strings.Count(got, "level=WARN") != 1 || strings.Contains(got, "heating") {
				t.Fatalf("logged %q, want one warning without the answer's text", got)
			}
		})
	}
}

func TestIndexLinkUnstored(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	link := func(t *testing.T, x *Index, docs ...Doc) []Link {
		t.Helper()
		links, err := x.Link(ctx, docs, answer)
		if err != nil {
			t.Fatal(err)
		}
		return links
	}
	t.Run("alone: embedded after the sentences, and nothing of it is kept", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		web := page(boilerLine)
		wantLinkedTo(t, answer, link(t, x, web), "web:1 "+reworded, "web:1 "+verbatim)

		f.embed.mu.Lock()
		calls := f.embed.calls
		f.embed.mu.Unlock()
		if len(calls) != 2 || !slices.Equal(calls[0], []string{reworded, verbatim}) ||
			!slices.Equal(calls[1], []string{split(0, web)[0].scored()}) {
			t.Fatalf("Embed calls %q, want the sentences, then the passage", calls)
		}
		if reads, rows, events := f.store.readsOf("web:1"), len(f.rows(t, "web:1", "m1")), len(f.events); reads != 0 || rows != 0 || events != 0 {
			t.Fatalf("%d reads, %d rows, %d events; want none", reads, rows, events)
		}
		x.mu.Lock()
		defer x.mu.Unlock()
		if len(x.queue) != 0 || len(x.files) != 0 || len(x.held) != 0 {
			t.Fatalf("%d queued, %d in memory, %d held; want none", len(x.queue), len(x.files), len(x.held))
		}
	})
	t.Run("a file with the same text comes first", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		wantLinkedTo(t, answer, link(t, x, f.boiler(t), page(boilerLine)), "a "+reworded, "a "+verbatim)
	})
	t.Run("a file with another text does not", func(t *testing.T) {
		f := newIndexFixture(t)
		x := f.start(t, 0)
		wantLinkedTo(t, answer, link(t, x, f.docOf(t, "a", "Nothing about it."), page(boilerLine)),
			"web:1 "+reworded, "web:1 "+verbatim)
	})
	t.Run("without a model: by keywords, and nothing is embedded", func(t *testing.T) {
		f := newIndexFixture(t)
		f.model.Store("")
		x := f.start(t, 0)
		wantLinkedTo(t, answer, link(t, x, page(boilerLine)), "web:1 "+verbatim)
		if n := f.callCount(); n != 0 {
			t.Fatalf("%d Embed calls, want none", n)
		}
	})
}

// TestIndexLinkUnstoredInBatches has a page of 17 passages: the first is about the heating, the last about the window
// and the garden.
func TestIndexLinkUnstoredInBatches(t *testing.T) {
	const windowed = "The window admits rain nightly." // near the 17th passage by meaning only
	const answer = reworded + "\n\n" + windowed + "\n\n" + verbatim
	lines := slices.Repeat([]string{"Something else."}, 17)
	lines[0], lines[16] = "The heating unit drips.", "The window frame leaks. "+verbatim
	byTopic := func(texts []string) [][]float32 {
		out := make([][]float32, len(texts))
		for i, s := range texts {
			switch {
			case strings.Contains(s, "heating"):
				out[i] = []float32{2, 0, 0}
			case strings.Contains(s, "window"), strings.Contains(s, "garden"):
				out[i] = []float32{0, 2, 0}
			default:
				out[i] = []float32{0, 0, 2}
			}
		}
		return out
	}
	for _, c := range []struct {
		name  string
		last  func(ctx context.Context, f *indexFixture) error // what the 17th passage's call does before it answers
		want  []string
		warns int
	}{
		{"all of them", func(context.Context, *indexFixture) error { return nil }, []string{reworded, windowed, verbatim}, 0},
		{"LinkWait ends", func(ctx context.Context, _ *indexFixture) error { <-ctx.Done(); return nil }, []string{reworded, verbatim}, 0},
		{"an error", func(context.Context, *indexFixture) error { return errors.New("server gone") }, []string{reworded, verbatim}, 1},
		{"the model changes", func(_ context.Context, f *indexFixture) error { f.model.Store("m2"); return nil }, []string{reworded, verbatim}, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newIndexFixture(t)
			f.embed.answer = func(ctx context.Context, call int, texts []string) ([][]float32, error) {
				if call == 3 {
					if err := c.last(ctx, f); err != nil {
						return nil, err
					}
				}
				return byTopic(texts), nil
			}
			var log bytes.Buffer
			x := f.start(t, 0)
			x.c.LinkWait = time.Second
			x.c.Logger = slog.New(slog.NewTextHandler(&log, nil))
			web := page(lines...)
			if n := len(split(0, web)); n != 17 {
				t.Fatalf("the page has %d passages, want 17", n)
			}
			links, err := x.Link(ctx, []Doc{web}, answer)
			if err != nil {
				t.Fatal(err)
			}
			want := make([]string, len(c.want))
			for i, s := range c.want {
				want[i] = "web:1 " + s
			}
			wantLinkedTo(t, answer, links, want...)

			f.embed.mu.Lock()
			var sizes []int
			for _, texts := range f.embed.calls {
				sizes = append(sizes, len(texts))
			}
			f.embed.mu.Unlock()
			if !slices.Equal(sizes, []int{3, 16, 1}) {
				t.Fatalf("Embed calls of %v texts, want the 3 sentences, then 16 and 1 passages", sizes)
			}
			got := log.String()
			if strings.Count(got, "level=WARN") != c.warns || strings.Count(got, "level=") != c.warns {
				t.Fatalf("logged %q, want %d warnings and nothing else", got, c.warns)
			}
			for _, word := range []string{"heating", "window", "garden", "lorem"} {
				if strings.Contains(got, word) {
					t.Fatalf("logged %q, with the answer's or the page's text", got)
				}
			}
		})
	}
}

func TestIndexLinkEnds(t *testing.T) {
	const answer = reworded + "\n\n" + verbatim
	for _, c := range []struct {
		name      string
		call      int // the Embed call that blocks: 1 is the file's, 2 the sentences', 3 the page's
		end       func(x *Index, cancel context.CancelFunc)
		cancelled bool
	}{
		{"its ctx, during Wait", 1, func(_ *Index, cancel context.CancelFunc) { cancel() }, true},
		{"its ctx, during Embed", 2, func(_ *Index, cancel context.CancelFunc) { cancel() }, true},
		{"its ctx, during the page's Embed", 3, func(_ *Index, cancel context.CancelFunc) { cancel() }, true},
		{"Close, during Wait", 1, func(x *Index, _ context.CancelFunc) { x.Close() }, false},
		{"Close, during Embed", 2, func(x *Index, _ context.CancelFunc) { x.Close() }, false},
		{"Close, during the page's Embed", 3, func(x *Index, _ context.CancelFunc) { x.Close() }, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newIndexFixture(t)
			started, _, _ := f.blockCall(c.call)
			var log bytes.Buffer
			x := f.start(t, 0)
			x.c.Logger = slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelWarn}))
			linkCtx, cancel := context.WithCancel(ctx)
			defer cancel()
			var docs []Doc
			if c.call == 3 {
				docs = []Doc{f.docOf(t, "a", "Nothing about it."), page(boilerLine)}
			} else {
				docs = []Doc{f.boiler(t)}
			}
			result := linking(linkCtx, x, answer, docs...)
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
			} else if c.call == 3 {
				wantLinkedTo(t, answer, got.links, "web:1 "+verbatim)
			}
			x.Close() // so nothing writes the log any more
			if log.Len() != 0 {
				t.Fatalf("logged %q, want nothing", log.String())
			}
		})
	}
}
