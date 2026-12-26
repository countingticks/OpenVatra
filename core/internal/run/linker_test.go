package run

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/web"
)

// fakeLinker is a Linker that records its calls and finds the same links each time. With gate set, each call waits for
// it to close, or for its ctx.
type fakeLinker struct {
	found []rag.Link
	gate  chan struct{}

	mu       sync.Mutex
	calls    []linkCall
	busy     bool
	overlaps bool // a call came while another ran
}

type linkCall struct {
	docs   []rag.Doc
	answer string
}

func (l *fakeLinker) Link(ctx context.Context, docs []rag.Doc, answer string) ([]rag.Link, error) {
	l.mu.Lock()
	l.calls = append(l.calls, linkCall{docs, answer})
	l.overlaps = l.overlaps || l.busy
	l.busy = true
	l.mu.Unlock()
	defer func() {
		l.mu.Lock()
		defer l.mu.Unlock()
		l.busy = false
	}()
	if l.gate != nil {
		select {
		case <-l.gate:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return l.found, nil
}

// asked is each call as "<answer>: <file ids>".
func (l *fakeLinker) asked() []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []string
	for _, c := range l.calls {
		s := c.answer + ":"
		for _, d := range c.docs {
			s += " " + d.ID
		}
		out = append(out, s)
	}
	return out
}

func (l *fakeLinker) wantAsked(t *testing.T, want ...string) {
	t.Helper()
	if got := l.asked(); !slices.Equal(got, want) {
		t.Fatalf("the linker was asked %q, want %q", got, want)
	}
}

// linksOrNil is the fixture's fake linker as a Linker, or a nil interface when there is none.
func (f *fixture) linksOrNil() Linker {
	if f.links == nil {
		return nil
	}
	return f.links
}

// useLinker gives the engine a fakeLinker that finds found, and the files f1 and f2; blocked makes it wait for its gate.
func (f *fixture) useLinker(blocked bool, found []rag.Link, turns ...providertest.Turn) (*fakeLinker, *fakeFiles) {
	f.links = &fakeLinker{found: found}
	if blocked {
		f.links.gate = make(chan struct{})
	}
	return f.links, f.useFiles(map[string]string{"f1": boilerFact, "f2": "The garden is green."}, turns...)
}

// linked is the run's first answer.linked, which may have come before the run's end that a test waited for.
func (f *fixture) linked(runID string) event.Event {
	f.t.Helper()
	if seen := f.seenOf("answer.linked", runID); len(seen) > 0 {
		return seen[0]
	}
	return f.waitFor("answer.linked", runID)
}

// untilAsked waits until the linker has had n calls.
func (f *fixture) untilAsked(n int) {
	f.t.Helper()
	waitUntil(f.t, func() bool { return len(f.links.asked()) == n })
}

// linkedRuns is the streams of the stored answer.linked events, oldest first.
func (f *fixture) linkedRuns() []string {
	f.t.Helper()
	var out []string
	for _, e := range f.storedOf("answer.linked") {
		out = append(out, strings.TrimPrefix(e.Stream, "run:"))
	}
	return out
}

func TestLinkAnAnswer(t *testing.T) {
	found := rag.Link{From: 1, To: 5, DocID: "f1", Page: 2, At: 3, Len: 9, Text: "the passage"}
	want := event.AnswerLink{From: 1, To: 5, AttachmentID: "f1", Page: 2, At: 3, Len: 9, Text: "the passage"}
	for _, c := range []struct {
		name  string
		found []rag.Link
		want  []event.AnswerLink
	}{
		{"with a match", []rag.Link{found}, []event.AnswerLink{want}},
		{"without a match", nil, []event.AnswerLink{}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			links, _ := f.useLinker(false, c.found, answer("It is KX4471."))
			ref, _ := f.sayWithFile("", boilerQuestion)
			e := f.linked(ref.RunID)

			call := links.calls[0]
			if len(links.calls) != 1 || call.answer != "It is KX4471." || len(call.docs) != 1 ||
				call.docs[0].ID != "f1" || call.docs[0].Text != boilerFact {
				t.Fatalf("calls %+v", links.calls)
			}
			message := f.storedOf("message.completed")[0]
			got := decodeAs[event.AnswerLinked](t, e)
			if got.ChatID != ref.ChatID || got.Seq != message.Seq || e.Seq <= message.Seq {
				t.Fatalf("event %d %+v, want it after message %d of chat %s", e.Seq, got, message.Seq, ref.ChatID)
			}
			if got.Links == nil || !slices.Equal(got.Links, c.want) {
				t.Fatalf("links %+v, want %+v", got.Links, c.want)
			}

			msgs, _, _, err := f.store.Transcript(bg, ref.ChatID)
			if err != nil {
				t.Fatal(err)
			}
			var stored []event.AnswerLink
			if err := json.Unmarshal(msgs[1].Links, &stored); err != nil || !slices.Equal(stored, c.want) || stored == nil {
				t.Fatalf("the transcript's links = %s, %v; want %+v", msgs[1].Links, err, c.want)
			}
		})
	}
}

func TestLinkOneAnswerAtATimeAfterTheRun(t *testing.T) {
	f := newFixture(t)
	links, _ := f.useLinker(true, nil, answer("a1"), answer("a2"))
	first, fin := f.sayWithFile("", boilerQuestion)
	if fin.State != "done" {
		t.Fatalf("finished %+v", fin)
	}
	f.untilAsked(1)
	second, fin := f.say(first.ChatID, "again?")
	if fin.State != "done" {
		t.Fatalf("the second question finished %+v while the first answer was matched", fin)
	}
	links.wantAsked(t, "a1: f1")
	if got := f.linkedRuns(); len(got) != 0 {
		t.Fatalf("links stored for %v before the linker was done", got)
	}

	close(links.gate)
	f.linked(second.RunID)
	links.wantAsked(t, "a1: f1", "a2: f1")
	if got, want := f.linkedRuns(), []string{first.RunID, second.RunID}; !slices.Equal(got, want) {
		t.Fatalf("links stored for %v, want %v", got, want)
	}
	if links.overlaps {
		t.Fatal("two answers were matched at once")
	}
}

func TestLinkPartialAnswers(t *testing.T) {
	f := newFixture(t)
	links, _ := f.useLinker(false, nil,
		providertest.Turn{Reasoning: []string{"hm"}, Hang: true},
		answer("no files"),
		providertest.Turn{Text: []string{"stopped"}, Hang: true},
		providertest.Turn{Text: []string{"failed"}, Err: errors.New("server gone")})
	stop := func(delta string) Ref {
		t.Helper()
		f.reqN++
		ref := f.start(Spec{Model: "m1", Text: "q", Attachments: []string{"f1"}, RequestID: fmt.Sprintf("req-%d", f.reqN)})
		f.waitFor(delta, ref.RunID)
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		return ref
	}
	stop("reasoning.delta")
	f.say("", "hello")
	stopped := stop("message.delta")
	failed, fin := f.sayWithFile("", "q")
	if fin.State != "failed" {
		t.Fatalf("finished %+v, want failed", fin)
	}
	f.linked(failed.RunID)
	links.wantAsked(t, "stopped: f1", "failed: f1")
	if got, want := f.linkedRuns(), []string{stopped.RunID, failed.RunID}; !slices.Equal(got, want) {
		t.Fatalf("links stored for %v, want %v", got, want)
	}
}

func TestLinkNothingWhenTheAnswerIsGone(t *testing.T) {
	for _, c := range []struct {
		name  string
		leave func(f *fixture, chatID string) (runs []string) // the runs it started, which are matched too
	}{
		{"the turn is sent again", func(f *fixture, chatID string) []string {
			again, _ := f.replace(chatID, "")
			return []string{again.RunID}
		}},
		{"the chat is deleted", func(f *fixture, chatID string) []string {
			if err := f.eng.DeleteChat(bg, chatID); err != nil {
				f.t.Fatal(err)
			}
			return nil
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t)
			links, _ := f.useLinker(true, nil, answer("a1"), answer("a2"), answer("a3"))
			ref, _ := f.sayWithFile("", boilerQuestion)
			f.untilAsked(1)
			want := c.leave(f, ref.ChatID)
			close(links.gate)
			later, _ := f.sayWithFile("", boilerQuestion)
			f.linked(later.RunID)
			if got := f.linkedRuns(); !slices.Equal(got, append(want, later.RunID)) {
				t.Fatalf("links stored for %v, want %v and not %s", got, append(want, later.RunID), ref.RunID)
			}
		})
	}
}

func TestLinkLeavesOutAFileThatIsGone(t *testing.T) {
	f := newFixture(t)
	links, files := f.useLinker(true, nil, answer("a1"), answer("a2"), answer("a3"))
	f.sayWithFile("", boilerQuestion)
	f.untilAsked(1)
	ask := func(ids ...string) Ref {
		f.reqN++
		ref := f.start(Spec{Model: "m1", Text: "q", Attachments: ids, RequestID: fmt.Sprintf("req-%d", f.reqN)})
		f.finished(ref.RunID)
		return ref
	}
	ask("f1", "f2")
	only := ask("f2")
	files.mu.Lock()
	delete(files.texts, "f2")
	files.mu.Unlock()
	close(links.gate)
	if got := decodeAs[event.AnswerLinked](t, f.linked(only.RunID)); got.Links == nil || len(got.Links) != 0 {
		t.Fatalf("links %+v of an answer whose only file is gone, want an empty list", got.Links)
	}
	links.wantAsked(t, "a1: f1", "a2: f1")
}

func TestLinkWebPages(t *testing.T) {
	three := hits("q", 3)
	pages := &fakeSearch{results: map[string][]web.Result{"q": three, "snippets": hits("s", 2)},
		errs: map[string]error{"fails": web.ErrQuota}, pages: pagesFor(three[0].URL, three[2].URL)}
	first := &fakeSearch{results: map[string][]web.Result{"q": hits("q", 1)}, pages: pagesFor(three[0].URL)}
	useWeb := func(f *fixture, fs *fakeSearch, found []rag.Link, turns ...providertest.Turn) *fakeLinker {
		f.links = &fakeLinker{found: found}
		f.useSearch(fs, turns...)
		return f.links
	}
	linksOf := func(f *fixture, ref Ref) []event.AnswerLink {
		return decodeAs[event.AnswerLinked](f.t, f.linked(ref.RunID)).Links
	}

	t.Run("without files: the pages the prompt held", func(t *testing.T) {
		f := newFixture(t)
		var log lockedBuffer
		f.logger = slog.New(slog.NewTextHandler(&log, nil))
		links := useWeb(f, pages, []rag.Link{
			{From: 0, To: 2, DocID: "web:3", Page: 1, At: 4, Len: 5, Text: "from three"},
			{From: 3, To: 5, DocID: "web:1", At: 6, Len: 7, Text: "from one"},
		}, answer(`["q"]`), answer("a1"))
		ref, _ := f.searchSend("hello")
		want := []event.AnswerLink{{From: 0, To: 2, Source: 3, Text: "from three"}, {From: 3, To: 5, Source: 1, Text: "from one"}}
		if got := linksOf(f, ref); !slices.Equal(got, want) {
			t.Fatalf("links %+v, want %+v", got, want)
		}
		links.wantAsked(t, "a1: web:1 web:3")
		docs := []rag.Doc{{ID: "web:1", Text: "page text 1", Unstored: true}, {ID: "web:3", Text: "page text 2", Unstored: true}}
		if got := links.calls[0].docs; !slices.Equal(got, docs) {
			t.Fatalf("docs %+v, want %+v", got, docs)
		}
		waitUntil(t, func() bool { return strings.Contains(log.String(), "answer matched") })
		if got := log.String(); !strings.Contains(got, "files=0 pages=2") || strings.Contains(got, "q.example") ||
			strings.Contains(got, "q title") || strings.Contains(got, "page text") || strings.Contains(got, "from one") {
			t.Fatalf("log:\n%s\nwant the counts and no address, title or text", got)
		}
	})
	t.Run("a PDF's link names the page", func(t *testing.T) {
		f := newFixture(t)
		paged := pagesFor(three[0].URL)
		page := paged[three[0].URL]
		page.Paged = true
		paged[three[0].URL] = page
		useWeb(f, &fakeSearch{results: map[string][]web.Result{"q": three}, pages: paged},
			[]rag.Link{{From: 0, To: 2, DocID: "web:1", Page: 7, At: 4, Len: 5, Text: "from the PDF"}},
			answer(`["q"]`), answer("a1"))
		ref, _ := f.searchSend("hello")
		want := []event.AnswerLink{{From: 0, To: 2, Source: 1, Page: 7, Text: "from the PDF"}}
		if got := linksOf(f, ref); !slices.Equal(got, want) {
			t.Fatalf("links %+v, want %+v", got, want)
		}
	})
	t.Run("beside a file", func(t *testing.T) {
		f := newFixture(t)
		f.search = first
		links, _ := f.useLinker(false, []rag.Link{
			{From: 0, To: 2, DocID: "f1", Page: 2, At: 3, Len: 9, Text: "from the file"},
			{From: 3, To: 5, DocID: "web:1", At: 6, Len: 7, Text: "from the page"},
		}, answer(`["q"]`), answer("a1"))
		ref, _ := f.searchSend("hello", "f1")
		want := []event.AnswerLink{
			{From: 0, To: 2, AttachmentID: "f1", Page: 2, At: 3, Len: 9, Text: "from the file"},
			{From: 3, To: 5, Source: 1, Text: "from the page"},
		}
		if got := linksOf(f, ref); !slices.Equal(got, want) {
			t.Fatalf("links %+v, want %+v", got, want)
		}
		links.wantAsked(t, "a1: f1 web:1")
		if docs := links.calls[0].docs; docs[0].Unstored || !docs[1].Unstored {
			t.Fatalf("docs %+v, want only the page Unstored", docs)
		}
	})
	t.Run("beside a file that is gone", func(t *testing.T) {
		f := newFixture(t)
		f.search = first
		links, files := f.useLinker(true, nil, answer("a1"), answer(`["q"]`), answer("a2"))
		f.sayWithFile("", boilerQuestion)
		f.untilAsked(1)
		ref, _ := f.searchSend("hello", "f1")
		files.mu.Lock()
		delete(files.texts, "f1")
		files.mu.Unlock()
		close(links.gate)
		f.linked(ref.RunID)
		links.wantAsked(t, "a1: f1", "a2: web:1")
	})
	t.Run("not with only snippets, nor after a failed search", func(t *testing.T) {
		f := newFixture(t)
		links := useWeb(f, pages, nil, answer(`["snippets"]`), answer("a1"), answer(`["fails"]`), answer("a2"),
			answer(`["q"]`), answer("a3"))
		f.searchSend("one")
		f.searchSend("two")
		later, _ := f.searchSend("three")
		f.linked(later.RunID)
		links.wantAsked(t, "a3: web:1 web:3")
		if got := f.linkedRuns(); !slices.Equal(got, []string{later.RunID}) {
			t.Fatalf("links stored for %v, want only %s", got, later.RunID)
		}
	})
	t.Run("not those of an earlier answer", func(t *testing.T) {
		f := newFixture(t)
		links := useWeb(f, first, nil, answer(`["q"]`), answer("a1"), answer("a2"), answer(`["q"]`), answer("a3"))
		searched, _ := f.searchSend("one")
		// The defaults have search off.
		if _, err := f.store.Log().Append(bg, "chat:"+searched.ChatID, event.DefaultChatOptions()); err != nil {
			t.Fatal(err)
		}
		f.say(searched.ChatID, "two")
		later, _ := f.searchSend("three")
		f.linked(later.RunID)
		links.wantAsked(t, "a1: web:1", "a3: web:1")
		if got, want := f.linkedRuns(), []string{searched.RunID, later.RunID}; !slices.Equal(got, want) {
			t.Fatalf("links stored for %v, want %v", got, want)
		}
	})
	t.Run("a stopped answer and a failed one", func(t *testing.T) {
		f := newFixture(t)
		links := useWeb(f, first, nil,
			answer(`["q"]`), providertest.Turn{Text: []string{"stopped"}, Hang: true},
			answer(`["q"]`), providertest.Turn{Text: []string{"failed"}, Err: errors.New("server gone")})
		stopped := f.start(Spec{Model: "m1", Text: "one", RequestID: "stopped", Options: searchOn()})
		f.waitFor("message.delta", stopped.RunID)
		if err := f.eng.Stop(bg, stopped.RunID); err != nil {
			t.Fatal(err)
		}
		f.finished(stopped.RunID)
		failed, fin := f.searchSend("two")
		if fin.State != "failed" {
			t.Fatalf("finished %+v, want failed", fin)
		}
		f.linked(failed.RunID)
		links.wantAsked(t, "stopped: web:1", "failed: web:1")
		if got, want := f.linkedRuns(), []string{stopped.RunID, failed.RunID}; !slices.Equal(got, want) {
			t.Fatalf("links stored for %v, want %v", got, want)
		}
	})
}

func TestLinkEndsWithTheEngine(t *testing.T) {
	f := newFixture(t)
	links, _ := f.useLinker(true, nil, answer("a1"), answer("a2"))
	ref, _ := f.sayWithFile("", boilerQuestion)
	f.untilAsked(1)
	f.say(ref.ChatID, "again?")
	closed := make(chan struct{})
	go func() {
		f.eng.Close()
		close(closed)
	}()
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("Close did not return within 5 s")
	}
	links.wantAsked(t, "a1: f1") // the queued answer is dropped
	if got := f.linkedRuns(); len(got) != 0 {
		t.Fatalf("links stored for %v, want none", got)
	}
}
