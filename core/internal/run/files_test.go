package run

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
)

const (
	boilerFact     = "The boiler serial number is KX4471."
	boilerQuestion = "What is the boiler serial number?"
	manualLine     = "[file: f1.txt, too long to include whole; the parts that match a question are given with it]"
	fileHeading    = "From the attached files (only the parts that match, not the whole text):"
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
