package run

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/rag"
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
	docs             []rag.Doc
	question, answer string
}

func (l *fakeLinker) Link(ctx context.Context, docs []rag.Doc, question, answer string) ([]rag.Link, error) {
	l.mu.Lock()
	l.calls = append(l.calls, linkCall{docs, question, answer})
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

func TestLinkGetsTheQuestionOfTheAnswer(t *testing.T) {
	f := newFixture(t)
	links, _ := f.useLinker(false, nil, answer("a1"), answer("a2"),
		providertest.Turn{Text: []string{"stopped"}, Hang: true}, answer("a4"), answer("a5"))
	want := func(n int, question, answer string) {
		t.Helper()
		f.untilAsked(n)
		links.mu.Lock()
		defer links.mu.Unlock()
		if got := links.calls[n-1]; got.question != question || got.answer != answer {
			t.Fatalf("call %d is for %q and %q, want %q and %q", n, got.question, got.answer, question, answer)
		}
	}
	ref, _ := f.sayWithFile("", "first?")
	want(1, "first?", "a1")
	f.say(ref.ChatID, "second?")
	want(2, "second?", "a2")

	// The last input before the stopped answer is not the one it answers.
	f.reqN++
	third := f.start(Spec{ChatID: ref.ChatID, Model: "m1", Text: "third?", RequestID: fmt.Sprintf("req-%d", f.reqN)})
	f.waitFor("message.delta", third.RunID)
	f.reqN++
	f.start(Spec{ChatID: ref.ChatID, Model: "m1", Text: "queued?", RequestID: fmt.Sprintf("req-%d", f.reqN)})
	if err := f.eng.Stop(bg, third.RunID); err != nil {
		t.Fatal(err)
	}
	want(3, "third?", "stopped")

	f.sayWithFile("", "")
	want(4, "", "a4")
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
