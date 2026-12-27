package run

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/rag"
)

const (
	boilerFact     = "The boiler serial number is KX4471."
	boilerQuestion = "What is the boiler serial number?"
	manualLine     = "[file: f1.txt, too long to include whole; the parts that match a question are given with it]"
	fileHeading    = "From the attached files (only the parts that match, not the whole text):"
	projectHeading = "From the project's files (only the parts that match, not the whole text):"
)

// manual is a text of n paragraphs of about 900 characters, a passage each; says is what a paragraph (from 1) starts
// with after its number.
func manual(n int, says map[int]string) string {
	lines := make([]string, n)
	for i := range lines {
		lines[i] = fmt.Sprintf("Paragraph %d. %s", i+1, says[i+1]) + strings.Repeat(" lorem ipsum", 72)
	}
	return strings.Join(lines, "\n")
}

// longManual is about 5,100 tokens, over half of the room of 6,144: it is searched, not sent whole.
func longManual() string { return manual(20, map[int]string{17: boilerFact}) }

// sayWithFile sends text with the file f1 (a new chat when chatID is "") and waits for the run to finish.
func (f *fixture) sayWithFile(chatID, text string) (Ref, event.RunFinished) {
	f.t.Helper()
	f.reqN++
	ref := f.start(Spec{ChatID: chatID, Model: "m1", Text: text, Attachments: []string{"f1"}, RequestID: fmt.Sprintf("req-%d", f.reqN)})
	return ref, f.finished(ref.RunID)
}

// fileBlock is the block of file passages at the end of sent, "" when there is none.
func fileBlock(sent string) string {
	if at := strings.Index(sent, fileHeading); at >= 0 {
		return sent[at:]
	}
	return ""
}

// lastStats is the stats of the last stored answer.
func (f *fixture) lastStats() event.MessageStats {
	f.t.Helper()
	answers := f.storedAnswers()
	if len(answers) == 0 {
		f.t.Fatal("no answer stored")
	}
	return answers[len(answers)-1].Stats
}

// indexPassage is the text of the one passage fakeIndex finds.
const indexPassage = "Found by the index."

// fakeIndex is a FileIndex that records its calls: "pending", "wait", "rank" and "related", each with the files' ids. Wait ends
// when release is closed or with its ctx.
type fakeIndex struct {
	release chan struct{}

	mu       sync.Mutex
	pending  bool
	recorded []string
}

func (x *fakeIndex) record(call string, docs []rag.Doc) {
	x.mu.Lock()
	defer x.mu.Unlock()
	for _, d := range docs {
		call += " " + d.ID
	}
	x.recorded = append(x.recorded, call)
}

func (x *fakeIndex) Pending(_ context.Context, docs []rag.Doc) bool {
	x.record("pending", docs)
	x.mu.Lock()
	defer x.mu.Unlock()
	return x.pending
}

func (x *fakeIndex) Wait(ctx context.Context, docs []rag.Doc) {
	x.record("wait", docs)
	select {
	case <-x.release:
	case <-ctx.Done():
	}
}

func (x *fakeIndex) Rank(_ context.Context, docs []rag.Doc, _ string) []rag.Passage {
	x.record("rank", docs)
	return []rag.Passage{{DocID: docs[0].ID, Name: docs[0].Name, Text: indexPassage, Match: true}}
}

func (x *fakeIndex) RankRelated(_ context.Context, docs []rag.Doc, _ string) []rag.Passage {
	x.record("related", docs)
	return []rag.Passage{{DocID: docs[0].ID, Name: docs[0].Name, Text: indexPassage, Match: true}}
}

func (x *fakeIndex) setPending(pending bool) {
	x.mu.Lock()
	defer x.mu.Unlock()
	x.pending = pending
}

func (x *fakeIndex) calls() []string {
	x.mu.Lock()
	defer x.mu.Unlock()
	return slices.Clone(x.recorded)
}

// wantCalls checks every call the engine has made to the index.
func (x *fakeIndex) wantCalls(t *testing.T, want ...string) {
	t.Helper()
	if got := x.calls(); !slices.Equal(got, want) {
		t.Fatalf("index calls %q, want %q", got, want)
	}
}

// indexOrNil is the fixture's fake index as a FileIndex, or a nil interface when there is none.
func (f *fixture) indexOrNil() FileIndex {
	if f.index == nil {
		return nil
	}
	return f.index
}

// useIndex gives the engine a fakeIndex and the file f1 with text; wait is its IndexWait.
func (f *fixture) useIndex(text string, pending bool, wait time.Duration, turns ...providertest.Turn) *fakeIndex {
	f.index, f.indexWait = &fakeIndex{pending: pending, release: make(chan struct{})}, wait
	f.useFiles(map[string]string{"f1": text}, turns...)
	return f.index
}

// untilIndexWait waits for the run to wait for the index without holding the lease.
func (f *fixture) untilIndexWait(runID string) {
	f.t.Helper()
	waitUntil(f.t, func() bool {
		return slices.Contains(f.index.calls(), "wait f1") && f.sched.State().Holder != runID
	})
}

func TestFileIndex(t *testing.T) {
	// indexed is what the model reads for boilerQuestion with the passage of fakeIndex.
	const indexed = "user:" + manualLine + "\n\n" + boilerQuestion + "\n\n" + fileHeading + "\n\n[f1.txt]\n" + indexPassage +
		"\n\n(1 of 1 passages of f1.txt)"

	t.Run("a ready index ranks at once under the same lease", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(longManual(), false, 0, answer("KX4471"))
		ref, fin := f.sayWithFile("", boilerQuestion)
		if fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		x.wantCalls(t, "pending f1", "rank f1")
		if n := f.grants(ref.RunID); n != 1 {
			t.Fatalf("%d leases, want 1", n)
		}
		if got := f.lastSent(0); got != indexed {
			t.Fatalf("sent %q, want %q", got, indexed)
		}
	})

	t.Run("another chat answers while the index is waited for", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(longManual(), true, time.Minute, answer("other"), answer("KX4471"))
		a := f.start(Spec{Model: "m1", Text: boilerQuestion, Attachments: []string{"f1"}, RequestID: "r1"})
		f.untilIndexWait(a.RunID)
		b := f.send("other", "r2")
		if fin := f.finished(b.RunID); fin.State != "done" {
			t.Fatalf("the second chat finished %+v", fin)
		}
		if s := f.runState(a.RunID); s != "running" {
			t.Fatalf("the first chat is %s, want running", s)
		}
		close(x.release)
		if fin := f.finished(a.RunID); fin.State != "done" {
			t.Fatalf("the first chat finished %+v", fin)
		}
		x.wantCalls(t, "pending f1", "wait f1", "rank f1")
		if n := f.grants(a.RunID); n != 2 {
			t.Fatalf("%d leases, want 2", n)
		}
		if got := f.lastSent(1); got != indexed {
			t.Fatalf("sent %q, want %q", got, indexed)
		}
	})

	t.Run("an index that takes too long is not waited for longer", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(longManual(), true, 10*time.Millisecond, answer("KX4471"))
		if _, fin := f.sayWithFile("", boilerQuestion); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		x.wantCalls(t, "pending f1", "wait f1", "rank f1")
		if got := f.lastSent(0); got != indexed {
			t.Fatalf("sent %q, want %q", got, indexed)
		}
	})

	t.Run("a compaction in the send does not wait again", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(longManual(), false, 10*time.Millisecond, answer("a1"), answer("a2"), answer("a3"), answer("SUMMARY"),
			answer("KX4471"))
		ref, _ := f.sayWithFile("", long("q1", 5000))
		f.say(ref.ChatID, long("q2", 2450))
		f.say(ref.ChatID, long("q3", 7350))
		if n := len(f.storedOf("compaction.completed")); n != 0 {
			t.Fatalf("%d compactions before the send", n)
		}
		before := len(x.calls())
		x.setPending(true)
		last, fin := f.say(ref.ChatID, boilerQuestion+" "+strings.Repeat("v", 3100))
		if fin.State != "done" || len(f.storedOf("compaction.completed")) != 1 || len(f.model.Requests()) != 5 {
			t.Fatalf("finished %+v, %d compactions, %d requests", fin, len(f.storedOf("compaction.completed")), len(f.model.Requests()))
		}
		if got, want := x.calls()[before:], []string{"pending f1", "wait f1", "rank f1", "pending f1", "rank f1"}; !slices.Equal(got, want) {
			t.Fatalf("index calls %q, want %q", got, want)
		}
		if n := f.grants(last.RunID); n != 2 {
			t.Fatalf("%d leases, want 2", n)
		}
	})

	t.Run("a stop ends the wait", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(longManual(), true, time.Minute, answer("KX4471"))
		ref := f.start(Spec{Model: "m1", Text: boilerQuestion, Attachments: []string{"f1"}, RequestID: "r1"})
		f.untilIndexWait(ref.RunID)
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		if s := f.runState(ref.RunID); s != "stopped" {
			t.Fatalf("state %s", s)
		}
		if n := len(f.model.Requests()); n != 0 {
			t.Fatalf("%d model requests, want none", n)
		}
		if s := f.sched.State(); s.Holder != "" || len(s.Waiting) != 0 {
			t.Fatalf("scheduler %+v, want no holder", s)
		}
		x.wantCalls(t, "pending f1", "wait f1")
	})

	t.Run("a chat without searched files never calls it", func(t *testing.T) {
		f := newFixture(t)
		x := f.useIndex(boilerFact, true, 0, answer("KX4471"), answer("a2"))
		ref, _ := f.sayWithFile("", boilerQuestion) // the file is small: it is sent whole
		if _, fin := f.say(ref.ChatID, "thanks"); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		x.wantCalls(t)
	})
}

func TestSearchedFiles(t *testing.T) {
	t.Run("a long file is searched for the question it comes with", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": longManual()}, answer("KX4471"))
		ref, fin := f.sayWithFile("", boilerQuestion)
		if fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		sent := f.lastSent(0)
		block := fileBlock(sent)
		if sent != "user:"+manualLine+"\n\n"+boilerQuestion+"\n\n"+block {
			t.Fatalf("sent %.400q", sent)
		}
		if !strings.Contains(block, "Paragraph 1. ") || !strings.Contains(block, "Paragraph 17. "+boilerFact) ||
			!strings.HasSuffix(block, " of 20 passages of f1.txt)") {
			t.Fatalf("block %q", block)
		}
		stats := f.lastStats()
		if !slices.Equal(stats.SearchedFiles, []string{"f1"}) || stats.FileTokens != budget.EstimateTokens(block) {
			t.Fatalf("stats %+v, want %d file tokens", stats, budget.EstimateTokens(block))
		}
		f.checkContext(ref.ChatID)
	})

	t.Run("the file's passages leave the count by their own tokens", func(t *testing.T) {
		f := newFixture(t)
		f.counter.extra = 7
		f.useFiles(map[string]string{"f1": longManual()}, exactly("ok", 5000))
		ref, _ := f.sayWithFile("", boilerQuestion)
		f.wantUsedWithout(ref.ChatID, fileBlock(f.lastSent(0)))
	})

	t.Run("a later message gets only what matches it, here nothing", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": longManual()}, answer("KX4471"), answer("bye"))
		ref, _ := f.sayWithFile("", boilerQuestion)
		f.say(ref.ChatID, "thanks a lot, bye")
		if got := f.lastSent(1); got != "user:thanks a lot, bye" {
			t.Fatalf("sent %.400q", got)
		}
		if stats := f.lastStats(); stats.FileTokens != 0 || !slices.Equal(stats.SearchedFiles, []string{"f1"}) {
			t.Fatalf("stats %+v", stats)
		}
	})

	t.Run("a short follow-up is searched for with the message before it", func(t *testing.T) {
		f := newFixture(t)
		text := manual(20, map[int]string{9: "The boiler warranty lasts five years.", 17: boilerFact})
		f.useFiles(map[string]string{"f1": text}, answer("KX4471"), answer("five years"))
		ref, _ := f.sayWithFile("", boilerQuestion)
		f.say(ref.ChatID, "and the warranty?")
		block := fileBlock(f.lastSent(1))
		// Paragraph 9 needs a word of each message, paragraph 17 only has the first one's.
		if !strings.Contains(block, "Paragraph 9. ") || !strings.Contains(block, "Paragraph 17. ") ||
			!strings.HasSuffix(block, "(2 of 20 passages of f1.txt)") {
			t.Fatalf("block %q", block)
		}
	})

	t.Run("a small file is sent whole and not searched", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": boilerFact}, answer("KX4471"))
		f.sayWithFile("", boilerQuestion)
		if got, want := f.lastSent(0), "user:"+budget.FileBlock("f1.txt", boilerFact)+"\n\n"+boilerQuestion; got != want {
			t.Fatalf("sent %q, want %q", got, want)
		}
		if stats := f.lastStats(); stats.FileTokens != 0 || len(stats.SearchedFiles) != 0 {
			t.Fatalf("stats %+v", stats)
		}
	})

	// summarised is a chat whose first message, with a small file, a compaction has replaced.
	summarised := func(t *testing.T) (*fixture, *fakeFiles, string) {
		f := newFixture(t)
		ff := f.useFiles(map[string]string{"f1": boilerFact}, answer("a1"), answer("a2"), answer("a3"), answer("a4"),
			answer("SUMMARY"), answer("ok"))
		ref, _ := f.sayWithFile("", "q1")
		for _, q := range []string{"q2", "q3", "q4"} {
			f.say(ref.ChatID, q)
		}
		compact, err := f.eng.Compact(bg, ref.ChatID, "")
		if err != nil {
			t.Fatal(err)
		}
		if fin := f.finished(compact.RunID); fin.State != "done" || len(f.storedOf("compaction.completed")) != 1 {
			t.Fatalf("finished %+v", fin)
		}
		return f, ff, ref.ChatID
	}

	t.Run("the file of a summarised message is searched", func(t *testing.T) {
		f, _, chatID := summarised(t)
		f.say(chatID, boilerQuestion)
		want := "user:" + boilerQuestion + "\n\n" + fileHeading + "\n\n[f1.txt]\n" + boilerFact + "\n\n(1 of 1 passages of f1.txt)"
		if got := f.lastSent(5); got != want {
			t.Fatalf("sent %q, want %q", got, want)
		}
		if stats := f.lastStats(); !slices.Equal(stats.SearchedFiles, []string{"f1"}) {
			t.Fatalf("stats %+v", stats)
		}
	})

	t.Run("a summarised message's file that is gone is left out", func(t *testing.T) {
		f, ff, chatID := summarised(t)
		ff.mu.Lock()
		delete(ff.texts, "f1")
		ff.mu.Unlock()
		if _, fin := f.say(chatID, boilerQuestion); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		if got := f.lastSent(5); got != "user:"+boilerQuestion {
			t.Fatalf("sent %q", got)
		}
	})

	t.Run("a retracted message's file is not searched", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": longManual()}, answer("KX4471"), answer("no idea"))
		ref, _ := f.sayWithFile("", boilerQuestion)
		again := f.start(Spec{ChatID: ref.ChatID, Text: boilerQuestion, ReplaceFrom: ref.RunID, RequestID: "req-again"})
		f.finished(again.RunID)
		if got := f.lastSent(1); got != "user:"+boilerQuestion {
			t.Fatalf("sent %.400q", got)
		}
		if stats := f.lastStats(); len(stats.SearchedFiles) != 0 {
			t.Fatalf("stats %+v", stats)
		}
	})

	t.Run("a whole file that a compaction in the send summarises is searched after it", func(t *testing.T) {
		// Trigger 4,916, Target 3,072: the last two turns stay, and the file's turn and the one after it go.
		f := newFixture(t)
		text := manual(5, map[int]string{4: boilerFact})
		f.useFiles(map[string]string{"f1": text}, answer("a1"), answer("a2"), answer("a3"), answer("SUMMARY"), answer("KX4471"))
		ref, _ := f.sayWithFile("", "q1")
		f.say(ref.ChatID, long("q2", 2450))
		f.say(ref.ChatID, long("q3", 7350))
		input := boilerQuestion + " " + strings.Repeat("v", 3100)
		if _, fin := f.say(ref.ChatID, input); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		done := f.storedOf("compaction.completed")
		if len(done) != 1 || len(f.model.Requests()) != 5 {
			t.Fatalf("%d compactions, %d requests", len(done), len(f.model.Requests()))
		}
		if comp := f.compactions()[0]; !strings.Contains(comp, budget.FileBlock("f1.txt", text)) {
			t.Fatalf("the file was not whole before the compaction: %.400q", comp)
		}
		sent := f.lastSent(4)
		block := fileBlock(sent)
		if sent != "user:"+input+"\n\n"+block || !strings.Contains(block, boilerFact) ||
			!strings.HasSuffix(block, "(1 of 5 passages of f1.txt)") {
			t.Fatalf("sent %q", sent)
		}
		stats := f.lastStats()
		if after := decodeAs[event.CompactionCompleted](t, done[0]).TokensAfter; stats.FileTokens == 0 ||
			after != stats.PromptTokens-stats.FileTokens-stats.RecallTokens || !slices.Equal(stats.SearchedFiles, []string{"f1"}) {
			t.Fatalf("tokensAfter %d, stats %+v", after, stats)
		}
	})

	t.Run("a compaction reads a searched file's line, not its text", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": longManual()}, answer("a1"), answer("a2"), answer("a3"), answer("a4"), answer("SUMMARY"))
		ref, _ := f.sayWithFile("", "q1")
		for _, q := range []string{"q2", "q3", "q4"} {
			f.say(ref.ChatID, q)
		}
		compact, err := f.eng.Compact(bg, ref.ChatID, "")
		if err != nil {
			t.Fatal(err)
		}
		f.finished(compact.RunID)
		comp := f.compactions()
		if len(comp) != 1 || !strings.Contains(comp[0], "User: "+manualLine+"\n\nq1") || strings.Contains(comp[0], "Paragraph 17") {
			t.Fatalf("compaction requests %.600q", comp)
		}
	})

	t.Run("a stopped answer keeps its searched files and their tokens", func(t *testing.T) {
		f := newFixture(t)
		f.useFiles(map[string]string{"f1": longManual()}, providertest.Turn{Text: []string{"par", "tial"}, Hang: true})
		ref := f.start(Spec{Model: "m1", Text: boilerQuestion, Attachments: []string{"f1"}, RequestID: "req-1"})
		f.waitFor("message.delta", ref.RunID)
		f.waitFor("message.delta", ref.RunID)
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		last := f.storedAnswers()[0]
		if !last.Partial || last.Stats.FileTokens != budget.EstimateTokens(fileBlock(f.lastSent(0))) || last.Stats.FileTokens == 0 ||
			!slices.Equal(last.Stats.SearchedFiles, []string{"f1"}) {
			t.Fatalf("answer %+v", last)
		}
	})
}

// useProject gives the engine a fakeFiles over texts and a project with the files ids, newest first.
func (f *fixture) useProject(texts map[string]string, ids []string, turns ...providertest.Turn) (*fakeFiles, string) {
	f.t.Helper()
	project := f.seedProject("")
	ff := f.useFiles(texts, turns...)
	ff.projects = map[string][]string{project: ids}
	return ff, project
}

// sayInProject sends text to a new chat of the project and waits for its run to finish.
func (f *fixture) sayInProject(project, text string, attachments ...string) (Ref, event.RunFinished) {
	f.t.Helper()
	f.reqN++
	ref := f.start(Spec{Model: "m1", Text: text, ProjectID: project, Attachments: attachments, RequestID: fmt.Sprintf("req-%d", f.reqN)})
	return ref, f.finished(ref.RunID)
}

// change runs fn while no call reads ff.
func (ff *fakeFiles) change(fn func()) {
	ff.mu.Lock()
	defer ff.mu.Unlock()
	fn()
}

func TestProjectFiles(t *testing.T) {
	system := func(f *fixture, i int) string { return f.model.Requests()[i].Messages[0].Parts[0].Text }
	// projectBlock is the block of one passage of about 900 characters, of n in the file.
	projectBlock := func(name, passage string, n int) string {
		return fmt.Sprintf("%s\n\n[%s]\n%s\n\n(1 of %d passages of %s)", projectHeading, name, passage, n, name)
	}
	law := manual(20, map[int]string{17: boilerFact})
	lawBlock := projectBlock("law.txt", strings.Split(law, "\n")[16], 20)

	t.Run("the passages that match go with the last message only, and not into the next prompt's known size", func(t *testing.T) {
		f := newFixture(t)
		f.links = &fakeLinker{}
		_, project := f.useProject(map[string]string{"law": law, "tax": manual(3, nil)}, []string{"tax", "law"},
			providertest.Turn{Text: []string{"KX4471"}, Usage: provider.Usage{PromptTokens: 3000, AnswerTokens: 5, Exact: true}}, answer("bye"))
		ref, fin := f.sayInProject(project, boilerQuestion)
		if fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		if got, want := f.lastSent(0), "user:"+boilerQuestion+"\n\n"+lawBlock; got != want {
			t.Fatalf("sent %q, want %q", got, want)
		}
		stats := f.lastStats()
		if stats.ProjectTokens != budget.EstimateTokens(lawBlock) || stats.FileTokens != 0 || len(stats.SearchedFiles) != 0 {
			t.Fatalf("stats %+v, want %d project tokens and no searched files", stats, budget.EstimateTokens(lawBlock))
		}
		f.untilAsked(1)
		f.links.wantAsked(t, "KX4471: law")
		f.checkContext(ref.ChatID)

		const next = "Thanks a lot, bye"
		f.say(ref.ChatID, next)
		if got, want := f.prompt(1), []string{"user:" + boilerQuestion, "assistant:KX4471", "user:" + next}; !slices.Equal(got, want) {
			t.Fatalf("sent %q, want %q", got, want)
		}
		known := 3000 - stats.ProjectTokens + budget.EstimateTokens("KX4471") + budget.EstimateTokens(next) + 2*perMessageTokens
		if got := f.lastStats(); got.ProjectTokens != 0 || got.PromptTokens != known {
			t.Fatalf("stats %+v, want a prompt of %d tokens and none of the project", got, known)
		}
	})

	t.Run("the project's passages leave the count by their own tokens", func(t *testing.T) {
		f := newFixture(t)
		f.counter.extra = 7
		_, project := f.useProject(map[string]string{"law": law}, []string{"law"}, exactly("ok", 5000))
		ref, _ := f.sayInProject(project, boilerQuestion)
		f.wantUsedWithout(ref.ChatID, lawBlock)
	})

	for _, tc := range []struct {
		name, text string
		block      bool
	}{
		{"a name among words picks passages by the text as typed", "/ask Thanks a lot, bye", false},
		{"a name alone picks passages by the prompt's text", "/ask", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			_, project := f.useProject(map[string]string{"law": law, "tax": manual(3, nil)}, []string{"tax", "law"}, answer("a1"))
			f.prompts = map[string]string{"ask": boilerQuestion}
			ref := f.start(Spec{Model: "m1", Text: tc.text, ProjectID: project, RequestID: "r1", Prompts: []string{"ask"}})
			if fin := f.finished(ref.RunID); fin.State != "done" {
				t.Fatalf("finished %+v", fin)
			}
			got := f.lastSent(0)
			typed := "user:" + budget.PromptBlock([]event.UsedPrompt{{Name: "ask", Text: boilerQuestion}}) + "\n\n" + tc.text
			if tc.block && got != typed+"\n\n"+lawBlock {
				t.Fatalf("sent %q, want the law passage", got)
			}
			if !tc.block && (!strings.HasPrefix(got, typed) || strings.Contains(got, "[law.txt]")) {
				t.Fatalf("sent %q, want no passage of law", got)
			}
		})
	}

	t.Run("every message queues what misses vectors and waits for none", func(t *testing.T) {
		f := newFixture(t)
		f.index = &fakeIndex{pending: true, release: make(chan struct{})}
		_, project := f.useProject(map[string]string{"law": law, "tax": "Tax."}, []string{"tax", "law"}, answer("a1"), answer("a2"))
		ref, fin := f.sayInProject(project, boilerQuestion)
		if fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		f.index.wantCalls(t, "pending tax law", "related tax law")
		if got, want := f.lastSent(0), "user:"+boilerQuestion+"\n\n"+projectBlock("tax.txt", indexPassage, 1); got != want {
			t.Fatalf("sent %q, want %q", got, want)
		}
		again, _ := f.say(ref.ChatID, boilerQuestion)
		f.index.wantCalls(t, "pending tax law", "related tax law", "pending tax law", "related tax law")
		for _, run := range []string{ref.RunID, again.RunID} {
			if n := f.grants(run); n != 1 {
				t.Fatalf("%d leases, want 1", n)
			}
		}
	})

	t.Run("a chat without a project asks for none", func(t *testing.T) {
		f := newFixture(t)
		f.index = &fakeIndex{}
		ff, _ := f.useProject(map[string]string{"law": law}, []string{"law"}, answer("a1"))
		f.say("", boilerQuestion)
		f.index.wantCalls(t)
		if got := f.lastSent(0); got != "user:"+boilerQuestion || len(ff.listed) != 0 {
			t.Fatalf("sent %q, listed %q", got, ff.listed)
		}
	})

	t.Run("a message names a file by its name, or by a longer one without the extension", func(t *testing.T) {
		for text, named := range map[string]bool{
			"Summarise CONTRACT.txt":      true,
			"Summarise the Contract, ok?": true,
			"Summarise it":                false,
			"Is that the law?":            false,
			"Summarise law.TXT":           true,
		} {
			t.Run(text, func(t *testing.T) {
				f := newFixture(t)
				id := "contract"
				if strings.Contains(strings.ToLower(text), "law") {
					id = "law"
				}
				_, project := f.useProject(map[string]string{id: manual(20, nil)}, []string{id}, answer("a1"))
				f.sayInProject(project, text)
				got := f.lastSent(0)
				if !named {
					if got != "user:"+text || f.lastStats().ProjectTokens != 0 {
						t.Fatalf("sent %.300q", got)
					}
					return
				}
				if !strings.HasPrefix(got, "user:"+text+"\n\n"+projectHeading+"\n\n["+id+".txt]\nParagraph 1. ") ||
					!strings.Contains(got, "\nParagraph 2. ") || !strings.HasSuffix(got, " of 20 passages of "+id+".txt)") {
					t.Fatalf("sent %q", got)
				}
			})
		}
	})

	t.Run("the system prompt ends with the files' names", func(t *testing.T) {
		f := newFixture(t)
		f.instructions = "Use metric units."
		_, project := f.useProject(map[string]string{"law": law, "tax": "Tax."}, []string{"tax", "law"}, answer("a1"))
		f.sayInProject(project, "hi")
		want := "\n\n# Instructions from the user\nUse metric units.\n\n" + projectFilesText + "tax.txt, law.txt"
		if got := system(f, 0); !strings.HasSuffix(got, want) {
			t.Fatalf("system prompt %q, want it to end %q", got, want)
		}
	})

	t.Run("the names stop at 500 tokens", func(t *testing.T) {
		f := newFixture(t)
		var ids []string
		for i := range 50 {
			ids = append(ids, strings.Repeat("n", 100)+string(rune('A'+i%26))+strings.Repeat("m", i/26))
		}
		_, project := f.useProject(nil, ids, answer("a1"))
		f.sayInProject(project, "hi")
		_, listed, _ := strings.Cut(system(f, 0), "Files: ")
		listed, more, _ := strings.Cut(listed, " and ")
		shown := strings.Split(listed, ", ")
		// A name of 105 characters and its comma are 31 tokens.
		if len(shown) != 16 || shown[0] != ids[0]+".txt" || more != "34 more" || budget.EstimateTokens(listed) > 500 {
			t.Fatalf("%d names of %d tokens, then %q", len(shown), budget.EstimateTokens(listed), more)
		}
	})

	t.Run("a project without files adds nothing", func(t *testing.T) {
		f := newFixture(t)
		f.index = &fakeIndex{}
		_, project := f.useProject(nil, nil, answer("a1"))
		f.sayInProject(project, boilerQuestion)
		if got := system(f, 0); strings.Contains(got, "# Files of this project") || f.lastSent(0) != "user:"+boilerQuestion {
			t.Fatalf("system prompt %q, sent %q", got, f.lastSent(0))
		}
		f.index.wantCalls(t)
	})

	t.Run("two inputs in one run: a file removed or added while a call is held counts for the next", func(t *testing.T) {
		f := newFixture(t)
		ff, project := f.useProject(map[string]string{"law": law, "gone": boilerFact}, []string{"law", "gone"}, answer("a1"), answer("a2"))
		release := f.model.holdCall(1)
		ref := f.start(Spec{Model: "m1", Text: boilerQuestion, ProjectID: project, RequestID: "r1"})
		f.entered()
		ff.change(func() {
			delete(ff.texts, "law") // removed: no longer listed
			delete(ff.texts, "gone")
			ff.texts["new"] = "The boiler serial number is NEW1."
			ff.projects[project] = []string{"new", "gone"} // the text of gone is lost, its row isn't
		})
		f.start(Spec{ChatID: ref.ChatID, Text: boilerQuestion, RequestID: "r2"})
		release()
		if fin := f.finished(ref.RunID); fin.State != "done" || len(f.model.Requests()) != 2 {
			t.Fatalf("finished %+v after %d requests", fin, len(f.model.Requests()))
		}
		if got := f.lastSent(0); !strings.Contains(got, "[law.txt]") || !strings.Contains(got, "[gone.txt]") {
			t.Fatalf("first sent %q", got)
		}
		if got, want := f.lastSent(1), "user:"+boilerQuestion+"\n\n"+projectBlock("new.txt", "The boiler serial number is NEW1.", 1); got != want {
			t.Fatalf("then sent %q, want %q", got, want)
		}
		if first, second := system(f, 0), system(f, 1); first != second || !strings.HasSuffix(first, "Files: law.txt, gone.txt") {
			t.Fatalf("system prompts %q and %q, want the names once per run", first, second)
		}
	})

	t.Run("a project deleted while a call is held gives no passages and no error", func(t *testing.T) {
		f := newFixture(t)
		ff, project := f.useProject(map[string]string{"law": law}, []string{"law"}, answer("a1"), answer("a2"))
		release := f.model.holdCall(1)
		ref := f.start(Spec{Model: "m1", Text: boilerQuestion, ProjectID: project, RequestID: "r1"})
		f.entered()
		if err := f.store.DeleteProject(bg, project); err != nil {
			t.Fatal(err)
		}
		ff.change(func() { ff.texts, ff.projects = nil, nil })
		f.start(Spec{ChatID: ref.ChatID, Text: boilerQuestion, RequestID: "r2"})
		release()
		if fin := f.finished(ref.RunID); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		if got := f.lastSent(1); got != "user:"+boilerQuestion {
			t.Fatalf("sent %q", got)
		}
	})

	t.Run("with a searched file of the chat, both blocks", func(t *testing.T) {
		f := newFixture(t)
		f.index = &fakeIndex{release: make(chan struct{})}
		_, project := f.useProject(map[string]string{"law": law, "f1": longManual()}, []string{"law"}, answer("a1"))
		f.sayInProject(project, boilerQuestion, "f1")
		f.index.wantCalls(t, "pending f1", "rank f1", "pending law", "related law")
		files := fileHeading + "\n\n[f1.txt]\n" + indexPassage + "\n\n(1 of 1 passages of f1.txt)"
		project1 := projectBlock("law.txt", indexPassage, 1)
		if got, want := f.lastSent(0), "user:"+strings.Join([]string{manualLine, boilerQuestion, files, project1}, "\n\n"); got != want {
			t.Fatalf("sent %q, want %q", got, want)
		}
		if stats := f.lastStats(); stats.FileTokens != budget.EstimateTokens(files) ||
			stats.ProjectTokens != budget.EstimateTokens(project1) || !slices.Equal(stats.SearchedFiles, []string{"f1"}) {
			t.Fatalf("stats %+v", stats)
		}
	})

	t.Run("a compaction in the send doesn't rank them again", func(t *testing.T) {
		f := newFixture(t)
		f.index = &fakeIndex{}
		_, project := f.useProject(map[string]string{"law": law}, []string{"law"}, answer("a1"), answer("a2"), answer("a3"),
			answer("SUMMARY"), answer("KX4471"))
		ref, _ := f.sayInProject(project, long("q1", 5000))
		f.say(ref.ChatID, long("q2", 2450))
		f.say(ref.ChatID, long("q3", 7350))
		before := len(f.index.calls())
		if _, fin := f.say(ref.ChatID, boilerQuestion+" "+strings.Repeat("v", 3100)); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		done := f.storedOf("compaction.completed")
		if len(done) != 1 || len(f.model.Requests()) != 5 {
			t.Fatalf("%d compactions, %d requests", len(done), len(f.model.Requests()))
		}
		if got, want := f.index.calls()[before:], []string{"pending law", "related law"}; !slices.Equal(got, want) {
			t.Fatalf("index calls %q, want %q", got, want)
		}
		if sent := f.lastSent(4); !strings.HasSuffix(sent, projectBlock("law.txt", indexPassage, 1)) {
			t.Fatalf("sent %q", sent)
		}
		stats := f.lastStats()
		if after := decodeAs[event.CompactionCompleted](t, done[0]).TokensAfter; stats.ProjectTokens == 0 ||
			after != stats.PromptTokens-stats.ProjectTokens-stats.RecallTokens {
			t.Fatalf("tokensAfter %d, stats %+v", after, stats)
		}
	})

	t.Run("a stopped answer has their tokens too", func(t *testing.T) {
		f := newFixture(t)
		_, project := f.useProject(map[string]string{"law": law}, []string{"law"}, providertest.Turn{Text: []string{"par", "tial"}, Hang: true})
		ref := f.start(Spec{Model: "m1", Text: boilerQuestion, ProjectID: project, RequestID: "r1"})
		f.waitFor("message.delta", ref.RunID)
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		if last := f.storedAnswers()[0]; !last.Partial || last.Stats.ProjectTokens != budget.EstimateTokens(lawBlock) {
			t.Fatalf("answer %+v", last)
		}
	})
}

func TestNames(t *testing.T) {
	for _, tt := range []struct {
		said, file string
		want       bool
	}{
		{"summarise port.pdf", "Port.pdf", true},
		{"this is important, reports too", "port.pdf", false},
		{"important: the port", "port.pdf", true},
		{"rezumă raportul, te rog", "Raport.pdf", true},
		{"despre „știri”", "Știri.txt", true},
		{"înștiri", "știri.txt", false},
		{"my_port", "port.pdf", true},
		{"see law", "law.txt", false}, // too short without its extension
		{"see law.txt", "law.txt", true},
	} {
		if got := names(tt.said, tt.file); got != tt.want {
			t.Errorf("names(%q, %q) = %v, want %v", tt.said, tt.file, got, tt.want)
		}
	}
}
