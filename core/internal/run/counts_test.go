package run

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/store"
	"github.com/countingticks/openvatra/core/internal/web"
)

// newCountsFixture is a fixture whose engine keeps counts in the store, refreshes only on fire and logs into the
// buffer. No count of its counter is the estimate.
func newCountsFixture(t *testing.T, turns ...providertest.Turn) (*fixture, *manualTimers, *lockedBuffer) {
	t.Helper()
	f := newFixture(t)
	f.counts = true
	f.counter.extra = 2
	log := &lockedBuffer{}
	f.logger = slog.New(slog.NewTextHandler(log, nil))
	return f, f.useManualTimers(turns...), log
}

// contextWhere waits for a chat.context of the chat that ok accepts.
func (f *fixture) contextWhere(chatID string, ok func(event.ChatContext) bool) event.ChatContext {
	f.t.Helper()
	for {
		c := decodeAs[event.ChatContext](f.t, f.waitFor("chat.context", ""))
		if c.ChatID == chatID && ok(c) {
			return c
		}
	}
}

// exact waits for the chat's numbers with messages messages and no estimate, whose parts have to add up.
func (f *fixture) exact(chatID string, messages int) event.ChatContext {
	f.t.Helper()
	c := f.contextWhere(chatID, func(c event.ChatContext) bool {
		return len(c.Estimated) == 0 && c.Parts.MessageCount == messages
	})
	if addUp(c.Parts) != c.Used {
		f.t.Fatalf("parts %+v don't add up to %d", c.Parts, c.Used)
	}
	return c
}

// addUp is the sum of the parts that make a prompt's size.
func addUp(p event.ChatContextParts) int {
	return p.System + p.Instructions + p.Summary + p.Messages + p.Files + p.Images + p.Search + p.Passages
}

// instructionsText is the user's instructions as the fixed prompt holds them and as they are counted.
func instructionsText(instructions string) string {
	return "\n\n# Instructions from the user\n" + instructions
}

// withholding is a CountStore that doesn't give out the count of a text until it is put again.
type withholding struct {
	CountStore
	mu     sync.Mutex
	hidden store.CountKey // the zero key = none
}

func (w *withholding) hide(text string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.hidden = textKey(text)
}

func (w *withholding) TokenCounts(ctx context.Context, chatID string, f store.TokenFile, keys []store.CountKey) (map[store.CountKey]int, error) {
	counts, err := w.CountStore.TokenCounts(ctx, chatID, f, keys)
	w.mu.Lock()
	defer w.mu.Unlock()
	delete(counts, w.hidden)
	return counts, err
}

func (w *withholding) PutTokenCounts(ctx context.Context, chatID string, f store.TokenFile, counts map[store.CountKey]int) error {
	w.mu.Lock()
	if _, ok := counts[w.hidden]; ok {
		w.hidden = store.CountKey{}
	}
	w.mu.Unlock()
	return w.CountStore.PutTokenCounts(ctx, chatID, f, counts)
}

// settled is exact for a chat whose run has finished: its last chat.context may be from before run.finished.
func (f *fixture) settled(chatID string, messages int) event.ChatContext {
	f.t.Helper()
	var c event.ChatContext
	waitUntil(f.t, func() bool {
		var ok bool
		c, ok = f.retainedContext(chatID)
		return ok && len(c.Estimated) == 0 && c.Parts.MessageCount == messages
	})
	return c
}

// idle waits until no chat is counted and none waits for it.
func (f *fixture) idle() {
	f.t.Helper()
	waitUntil(f.t, func() bool {
		q := &f.eng.counts
		q.mu.Lock()
		defer q.mu.Unlock()
		return q.done == nil
	})
}

// written is a new chat with one turn written by hand: the text, answered with "ok".
func (f *fixture) written(text string, files ...event.Attachment) string {
	f.t.Helper()
	chatID := f.newChat()
	f.appendAnswer(chatID, text, "ok", event.MessageStats{}, files)
	return chatID
}

// tokens is what the fake counts of a text.
func (f *fixture) tokens(text string) int { return f.counter.tokens(text) }

func TestAnAnsweredChatIsCountedOnce(t *testing.T) {
	f, m, _ := newCountsFixture(t, answer("Hello there"))
	release := f.model.holdCall(1)
	ref := f.send("hi", "r1")
	f.entered()
	f.exact(ref.ChatID, 1) // the prompt being answered
	f.idle()
	f.published()

	release()
	f.waitFor("message.completed", ref.RunID)
	first := f.contextWhere(ref.ChatID, func(event.ChatContext) bool { return true })
	if want := []string{"used", "messages"}; !slices.Equal(first.Estimated, want) || first.Parts.MessageCount != 2 {
		t.Fatalf("first published %+v, want the estimates %q", first, want)
	}
	got := f.exact(ref.ChatID, 2)
	_, requests := f.counter.asks()
	next := requests[len(requests)-1]
	if want := f.counter.requestTokens(next); len(next.Messages) != 3 || got.Used != want || got.Parts.System != f.tokens(systemPrompt()) {
		t.Fatalf("published %+v, want %d of a prompt of 3 messages", got, want)
	}
	f.idle()
	for range 10 {
		f.eng.ModelsChanged()
		m.fire()
	}
	f.idle()
	f.wantPublished()
}

func TestTheTotalIsTheCountOfThePromptSent(t *testing.T) {
	toggle := provider.Thinking{Mode: provider.ThinkingToggle, Efforts: []string{"low", "medium", "high"}}
	options := func(change func(o *event.ChatOptions)) *event.ChatOptions {
		o := event.DefaultChatOptions()
		change(&o)
		return &o
	}
	for _, tc := range []struct {
		name  string
		setup func(f *fixture, s *Spec) // before the engine is made
		calls int                       // the answer's call; 0 = 1
		check func(t *testing.T, f *fixture, c event.ChatContext)
	}{
		{name: "plain text"},
		{name: "a file",
			setup: func(f *fixture, s *Spec) {
				f.files, s.Attachments = &fakeFiles{texts: map[string]string{"f1": "the attached notes"}}, []string{"f1"}
			},
			check: func(t *testing.T, f *fixture, c event.ChatContext) {
				if want := f.tokens(budget.FileBlock("f1.txt", "the attached notes")); c.Parts.Files != want {
					t.Errorf("files %d, want %d", c.Parts.Files, want)
				}
			}},
		{name: "two images",
			setup: func(f *fixture, s *Spec) {
				f.vision = true
				f.files, s.Attachments = &fakeFiles{images: map[string]string{"i1": "a.png", "i2": "b.png"}}, []string{"i1", "i2"}
			},
			check: func(t *testing.T, f *fixture, c event.ChatContext) {
				if c.Parts.Images != 2*imageCount || c.Parts.Files != 0 {
					t.Errorf("parts %+v, want two images of %d and no files", c.Parts, imageCount)
				}
			}},
		{name: "a search", calls: 2,
			setup: func(f *fixture, s *Spec) {
				f.search, s.Options = &fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}, searchOn()
			},
			check: func(t *testing.T, f *fixture, c event.ChatContext) {
				if want := f.lastStats().SearchTokens; c.Parts.Search != want || want == 0 {
					t.Errorf("search %d, want the block's %d", c.Parts.Search, want)
				}
			}},
		{name: "a summary",
			setup: func(f *fixture, s *Spec) {
				s.ChatID, s.Model = f.newChat(), ""
				f.appendAnswer(s.ChatID, "q0", "a0", event.MessageStats{}, nil)
				kept := f.appendAnswer(s.ChatID, "q1", "a1", event.MessageStats{}, nil)
				f.appendAnswer(s.ChatID, "q2", "a2", event.MessageStats{}, nil,
					event.CompactionCompleted{ChatID: s.ChatID, Summary: "SUMMARY", FirstKeptSeq: kept})
			},
			check: func(t *testing.T, f *fixture, c event.ChatContext) {
				system := f.model.Requests()[0].Messages[0].Parts[0].Text
				if !strings.HasSuffix(system, "SUMMARY") || c.Parts.System != f.tokens(systemPrompt()) {
					t.Errorf("system %d, want the fixed prompt alone, of %q", c.Parts.System, system)
				}
				if want := f.tokens(system) - f.tokens(systemPrompt()); c.Parts.Summary != want || want == 0 {
					t.Errorf("summary %d, want %d", c.Parts.Summary, want)
				}
			}},
		{name: "instructions of every kind",
			setup: func(f *fixture, s *Spec) {
				f.instructions, f.personas = "Use metric units.", map[string]string{"guide": "You are a travel guide."}
				s.Options = options(func(o *event.ChatOptions) { o.Persona, o.Instructions = "guide", "Be brief." })
				s.ProjectID = f.seedProject("We are planning a trip.")
				f.files = &fakeFiles{texts: map[string]string{"f1": "alpha"}, projects: map[string][]string{s.ProjectID: {"f1"}}}
			},
			check: func(t *testing.T, f *fixture, c event.ChatContext) {
				system := f.model.Requests()[0].Messages[0].Parts[0].Text
				for _, text := range []string{"metric", "travel guide", "Be brief", "a trip", "f1.txt"} {
					if !strings.Contains(system, text) {
						t.Errorf("system prompt %q, want %q in it", system, text)
					}
				}
				if p := c.Parts; p.System+p.Instructions != f.tokens(system) || p.System <= 0 || p.Instructions <= 0 {
					t.Errorf("system %d and instructions %d, want both and %d in all", p.System, p.Instructions, f.tokens(system))
				}
				alone := f.written("hello") // the same chat without a project
				own := options(func(o *event.ChatOptions) { o.Persona, o.Instructions = "guide", "Be brief." })
				if _, err := f.store.Log().Append(bg, "chat:"+alone, *own); err != nil {
					t.Fatal(err)
				}
				f.contextOf(alone)
				if got := f.exact(alone, 2).Parts; got.Instructions == 0 || c.Parts.System <= got.System {
					t.Errorf("system %d, want more than %d, without the file names", c.Parts.System, got.System)
				}
			}},
		{name: "thinking off",
			setup: func(f *fixture, s *Spec) {
				f.thinking, s.Options = toggle, options(func(o *event.ChatOptions) { o.Thinking = false })
			},
			check: func(t *testing.T, f *fixture, _ event.ChatContext) {
				if !f.model.Requests()[0].NoThinking {
					t.Error("the model was asked to think")
				}
			}},
		{name: "thinking on",
			setup: func(f *fixture, s *Spec) {
				f.thinking, s.Options = toggle, options(func(o *event.ChatOptions) { o.Thinking, o.Effort = true, "high" })
			},
			check: func(t *testing.T, f *fixture, _ event.ChatContext) {
				if r := f.model.Requests()[0]; r.NoThinking || r.Effort != "high" {
					t.Errorf("sent NoThinking %v and effort %q, want thinking at high", r.NoThinking, r.Effort)
				}
			}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, _, _ := newCountsFixture(t)
			spec := Spec{Model: "m1", Text: "hello", RequestID: "r1"}
			if tc.setup != nil {
				tc.setup(f, &spec)
			}
			call, turns := max(tc.calls, 1), []providertest.Turn{answer("ok")}
			if call == 2 {
				turns = append([]providertest.Turn{answer(`["a"]`)}, turns...)
			}
			f.useManualTimers(turns...)
			release := f.model.holdCall(call)
			ref := f.start(spec)
			messages := 1
			if spec.ChatID != "" {
				messages = 5
			}
			got := f.contextWhere(ref.ChatID, func(c event.ChatContext) bool {
				return len(c.Estimated) == 0 && c.Parts.MessageCount == messages && (call == 1 || c.Parts.Search > 0)
			})
			release()
			f.finished(ref.RunID)
			if want := f.counter.requestTokens(f.model.Requests()[call-1]); got.Used != want {
				t.Errorf("used %d, the prompt sent had %d", got.Used, want)
			}
			if addUp(got.Parts) != got.Used {
				t.Errorf("parts %+v don't add up to %d", got.Parts, got.Used)
			}
			if tc.check != nil {
				tc.check(t, f, got)
			}
		})
	}
}

func TestAfterASearchTheTotalIsTheNextPrompts(t *testing.T) {
	f, _, _ := newCountsFixture(t)
	f.search = &fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}
	f.useManualTimers(answer(`["a"]`), answer("ok"), answer(`["a"]`), answer("ok2"))
	ref, _ := f.searchSend("hello")
	got := f.settled(ref.ChatID, 2)
	if got.Parts.Search != 0 {
		t.Fatalf("search %d after the answer, want 0", got.Parts.Search)
	}
	f.say(ref.ChatID, "and now?")
	next := f.model.Requests()[3]
	next.Messages = next.Messages[:len(next.Messages)-1] // all but the new message
	if want := f.counter.requestTokens(next); got.Used != want {
		t.Fatalf("used %d after the search, the next prompt starts with %d", got.Used, want)
	}
}

func TestCountsWaitForTheModel(t *testing.T) {
	f, m, _ := newCountsFixture(t)
	f.counter.setReady(false)
	older, last := f.written("older"), f.written("last")
	for _, id := range []string{older, last} {
		if got := f.contextOf(id).Estimated; !slices.Contains(got, "used") {
			t.Fatalf("estimated %q, want used in it", got)
		}
		f.idle()
	}
	wantNothing := func(when string) {
		t.Helper()
		f.idle()
		if texts, requests := f.counter.asks(); len(texts)+len(requests) != 0 {
			t.Fatalf("%s: counted %q and %d requests, want nothing", when, texts, len(requests))
		}
		f.wantPublished()
	}
	wantNothing("not ready")
	f.eng.ModelsChanged()
	m.fire()
	wantNothing("a signal, still not ready")

	f.counter.setReady(true)
	f.eng.ModelsChanged()
	m.fire()
	f.exact(last, 2)
	f.idle()
	f.wantPublished() // neither the older chat nor the last one again
	if got := f.contextOf(last); len(got.Estimated) != 0 {
		t.Fatalf("estimated %q, want nothing", got.Estimated)
	}
}

func TestCountsHoldWithoutTheModel(t *testing.T) {
	f, _, _ := newCountsFixture(t, answer("Hello there"))
	ref := f.send("hi", "r1")
	f.finished(ref.RunID)
	want := f.settled(ref.ChatID, 2)
	f.eng.Close()
	f.counter.setReady(false)
	f.counter.forget()
	f.useManualTimers()
	if got := f.contextOf(ref.ChatID); got.Used != want.Used || got.Parts != want.Parts || len(got.Estimated) != 0 {
		t.Fatalf("context %+v after a restart, want %+v", got, want)
	}
	f.idle()
	if texts, requests := f.counter.asks(); len(texts)+len(requests) != 0 {
		t.Fatalf("counted %q and %d requests again", texts, len(requests))
	}
}

// unload makes the model one that isn't loaded, whose texts can be counted.
func (f *fixture) unload() {
	f.counter.setReady(false)
	f.counter.offline = true
}

func TestAnUnloadedModelsTextsAreCounted(t *testing.T) {
	const notes = "the attached notes"
	block := budget.FileBlock("f1.txt", notes)
	// chat is one never answered by the model it has, which isn't loaded, with a file; its numbers were read once.
	chat := func(t *testing.T, setup func(c *counter)) (*fixture, *manualTimers, string, *lockedBuffer) {
		t.Helper()
		f, _, log := newCountsFixture(t)
		f.files = &fakeFiles{texts: map[string]string{"f1": notes}}
		f.unload()
		if setup != nil {
			setup(f.counter)
		}
		m := f.useManualTimers()
		chatID := f.written("a question", event.Attachment{ID: "f1", Kind: "text", Name: "f1.txt"})
		if got, want := f.contextOf(chatID).Estimated, []string{"used", "system", "messages", "files"}; !slices.Equal(got, want) {
			t.Fatalf("estimated %q, want %q", got, want)
		}
		f.idle()
		return f, m, chatID, log
	}
	// again reads the chat again, which asks for nothing and publishes nothing.
	again := func(t *testing.T, f *fixture, chatID string) {
		t.Helper()
		f.published()
		before := f.counter.batchesAsked()
		for range 3 {
			f.contextOf(chatID)
			f.idle()
		}
		if n := f.counter.batchesAsked() - before; n != 0 {
			t.Fatalf("texts were counted %d times more", n)
		}
		f.wantPublished()
	}

	t.Run("never answered by this model", func(t *testing.T) {
		f, _, chatID, log := chat(t, nil)
		got := f.contextWhere(chatID, func(event.ChatContext) bool { return true })
		if want := []string{"used", "messages"}; !slices.Equal(got.Estimated, want) {
			t.Fatalf("estimated %q, want %q", got.Estimated, want)
		}
		if got.Parts.System != f.tokens(systemPrompt()) || got.Parts.Files != f.tokens(block) {
			t.Errorf("parts %+v, want the counts of the system text and the file", got.Parts)
		}
		texts, _ := f.counter.asks()
		if n := f.counter.batchesAsked(); n != 1 || len(texts) != 4 {
			t.Fatalf("counted %q in %d calls, want the system text, the file and two messages in one", texts, n)
		}
		want := 3 * perMessageTokens
		for _, text := range texts {
			if text != block { // it is in its message too
				want += f.tokens(text)
			}
		}
		if got.Used != want {
			t.Errorf("used %d, want %d", got.Used, want)
		}
		again(t, f, chatID)
		if s := log.String(); strings.Contains(s, "level=WARN") {
			t.Errorf("logged %q, want no warning", s)
		}
	})

	t.Run("answered by it, with new instructions", func(t *testing.T) {
		f, _, _ := newCountsFixture(t)
		chatID := f.written("hi")
		f.contextOf(chatID)
		before := f.exact(chatID, 2)
		f.idle()
		f.counter.forget()
		f.unload()
		f.instructions = "Prefer simple words."
		f.contextOf(chatID)
		if got := f.exact(chatID, 2); got.Parts.Messages != before.Parts.Messages || got.Parts.Instructions <= 0 {
			t.Fatalf("parts %+v, want the messages of %+v and instructions", got.Parts, before.Parts)
		}
		own := instructionsText("Prefer simple words.")
		if texts, _ := f.counter.asks(); !slices.Equal(texts, []string{systemPrompt() + own, own}) {
			t.Fatalf("counted %q, want the new system text and the instructions", texts)
		}
		again(t, f, chatID)
	})

	t.Run("a text that can't be counted stays an estimate", func(t *testing.T) {
		f, _, chatID, _ := chat(t, func(c *counter) { c.uncountable = block })
		got := f.contextWhere(chatID, func(event.ChatContext) bool { return true })
		if want := []string{"used", "messages", "files"}; !slices.Equal(got.Estimated, want) {
			t.Fatalf("estimated %q, want %q", got.Estimated, want)
		}
		if got.Parts.System != f.tokens(systemPrompt()) || got.Parts.Files != budget.EstimateTokens(block) {
			t.Errorf("parts %+v, want the system text's count and the file's estimate", got.Parts)
		}
		again(t, f, chatID)
	})

	for name, fault := range map[string]error{"failing": errors.New("no such tool"), "late": context.DeadlineExceeded} {
		t.Run(name+": the estimates stay, until the model is loaded", func(t *testing.T) {
			f, m, chatID, log := chat(t, func(c *counter) { c.err = fault })
			if n := f.counter.batchesAsked(); n != 1 {
				t.Fatalf("asked %d times, want once", n)
			}
			f.wantPublished()
			again(t, f, chatID)
			if got, want := f.contextOf(chatID).Estimated, []string{"used", "system", "messages", "files"}; !slices.Equal(got, want) {
				t.Fatalf("estimated %q, want %q", got, want)
			}
			f.idle()
			if s := log.String(); strings.Count(s, "level=WARN") != 1 || strings.Contains(s, "a question") {
				t.Fatalf("logged %q, want one warning without the text", s)
			}

			f.counter.err = nil
			f.counter.setReady(true)
			f.eng.ModelsChanged()
			m.fire()
			f.exact(chatID, 2)
		})
	}

	t.Run("a deleted chat leaves nothing in memory", func(t *testing.T) {
		f, _, chatID, _ := chat(t, func(c *counter) { c.uncounted = true })
		if err := f.eng.DeleteChat(bg, chatID); err != nil {
			t.Fatal(err)
		}
		if n := len(f.eng.unanswered.chats); n != 0 {
			t.Fatalf("%d chats are still in memory", n)
		}
	})
}

func TestARunDoesNotWaitForAnUnloadedCount(t *testing.T) {
	f, _, _ := newCountsFixture(t)
	f.unload()
	f.counter.onTexts = func(ctx context.Context) error { // it ends with the engine
		<-ctx.Done()
		return ctx.Err()
	}
	f.useManualTimers(answer("done"))
	ref := f.send("hi", "r1")
	if fin := f.finished(ref.RunID); fin.State != "done" {
		t.Fatalf("finished %+v", fin)
	}
}

func TestOnlyWhatChangedIsCounted(t *testing.T) {
	// counted is a chat with these instructions whose numbers are exact, with nothing asked for yet.
	counted := func(t *testing.T, instructions string) (*fixture, *manualTimers, string, event.ChatContext) {
		t.Helper()
		f, m, _ := newCountsFixture(t)
		f.instructions = instructions
		chatID := f.written("hi")
		f.contextOf(chatID)
		before := f.exact(chatID, 2)
		f.idle()
		f.counter.forget()
		return f, m, chatID, before
	}

	t.Run("another day, the same instructions: the new fixed prompt alone", func(t *testing.T) {
		const words = "Prefer simple words."
		f, _, chatID, before := counted(t, words)
		f.clockMu.Lock()
		f.ticks += 24 * time.Hour
		f.clockMu.Unlock()
		f.contextOf(chatID)
		got := f.exact(chatID, 2)
		if got.Parts.Instructions != before.Parts.Instructions || got.Parts.Instructions != f.tokens(instructionsText(words)) {
			t.Fatalf("instructions %d, %d the day before", got.Parts.Instructions, before.Parts.Instructions)
		}
		texts, requests := f.counter.asks()
		if len(texts) != 1 || !strings.HasPrefix(texts[0], "You are a helpful assistant") || !strings.HasSuffix(texts[0], words) || len(requests) != 0 {
			t.Fatalf("counted %q and %d requests, want the new fixed prompt alone", texts, len(requests))
		}
	})

	t.Run("another day: the system text alone", func(t *testing.T) {
		f, _, chatID, before := counted(t, "")
		f.clockMu.Lock()
		f.ticks += 24 * time.Hour
		f.clockMu.Unlock()
		if got, want := f.contextOf(chatID).Estimated, []string{"used", "system", "messages"}; !slices.Equal(got, want) {
			t.Fatalf("estimated %q, want %q", got, want)
		}
		if got := f.exact(chatID, 2); got.Parts.Messages != before.Parts.Messages {
			t.Fatalf("messages %d, %d the day before", got.Parts.Messages, before.Parts.Messages)
		}
		texts, requests := f.counter.asks()
		if len(texts) != 1 || texts[0] == systemPrompt() || !strings.HasPrefix(texts[0], "You are a helpful assistant") || len(requests) != 0 {
			t.Fatalf("counted %q and %d requests, want the new system prompt alone", texts, len(requests))
		}
	})

	t.Run("other instructions, the model unloaded: the messages keep their size", func(t *testing.T) {
		f, _, chatID, before := counted(t, "")
		f.counter.setReady(false)
		f.instructions = strings.Repeat("Prefer simple words. ", 20)
		got := f.contextOf(chatID)
		if want := []string{"used", "system", "instructions", "messages"}; !slices.Equal(got.Estimated, want) {
			t.Fatalf("estimated %q, want %q", got.Estimated, want)
		}
		if got.Parts.Messages != before.Parts.Messages || got.Parts.Instructions <= 0 {
			t.Fatalf("parts %+v, want the messages of %+v and instructions", got.Parts, before.Parts)
		}
	})

	t.Run("counts kept without the instructions' text: the total stays exact, and that text is counted", func(t *testing.T) {
		const words = "Prefer simple words."
		f, _, _ := newCountsFixture(t)
		kept := &withholding{CountStore: f.store}
		f.countStore, f.instructions = kept, words
		f.useManualTimers()
		chatID := f.written("hi")
		f.contextOf(chatID)
		before := f.exact(chatID, 2)
		f.idle()
		f.counter.forget()

		kept.hide(instructionsText(words))
		got := f.contextOf(chatID)
		if want := []string{"system", "instructions", "messages"}; !slices.Equal(got.Estimated, want) || got.Used != before.Used {
			t.Fatalf("%d with the estimates %q, want %d with %q", got.Used, got.Estimated, before.Used, want)
		}
		if after := f.exact(chatID, 2); after.Used != before.Used || after.Parts != before.Parts {
			t.Fatalf("context %+v once counted, want %+v", after, before)
		}
		f.idle()
		if texts, requests := f.counter.asks(); !slices.Equal(texts, []string{instructionsText(words)}) || len(requests) != 0 {
			t.Fatalf("counted %q and %d requests, want the instructions alone", texts, len(requests))
		}
	})

	for _, tc := range []struct {
		name   string
		change func(f *fixture)
		texts  int
	}{
		{"another file under the same name", func(f *fixture) { f.fileTime.Store(9) }, 1},
		{"another variant", func(f *fixture) { f.variant.Store("--jinja") }, 0},
	} {
		t.Run(tc.name+": the request again", func(t *testing.T) {
			f, m, chatID, before := counted(t, "")
			tc.change(f)
			f.eng.ModelsChanged()
			m.fire()
			if got := f.published(); len(got) != 1 || !slices.Contains(got[0].Estimated, "used") {
				t.Fatalf("published %+v, want the chat with an estimate", got)
			}
			f.idle()
			if texts, requests := f.counter.asks(); len(texts)+len(requests) != 0 {
				t.Fatalf("the refresh counted %q and %d requests, want nothing", texts, len(requests))
			}

			f.contextOf(chatID)
			if got := f.exact(chatID, 2); got.Used != before.Used {
				t.Fatalf("used %d, %d before", got.Used, before.Used)
			}
			if texts, requests := f.counter.asks(); len(texts) != tc.texts || len(requests) != 1 {
				t.Fatalf("counted %q and %d requests, want %d texts and the request", texts, len(requests), tc.texts)
			}
		})
	}
}

func TestARequestThatCannotBeCounted(t *testing.T) {
	f, _, log := newCountsFixture(t)
	f.counter.onRequest = func(context.Context) error { return errors.New("no user query found") }
	chatID := f.written("a question")
	f.contextOf(chatID)
	got := f.contextWhere(chatID, func(event.ChatContext) bool { return true })
	if want := []string{"used", "messages"}; !slices.Equal(got.Estimated, want) {
		t.Fatalf("estimated %q, want %q", got.Estimated, want)
	}
	want := f.tokens(systemPrompt()) + f.tokens("a question") + f.tokens("ok") + 3*perMessageTokens
	if got.Used != want || got.Parts.System != f.tokens(systemPrompt()) {
		t.Fatalf("context %+v, want %d from the counted texts", got, want)
	}
	f.contextOf(chatID)
	f.idle()
	f.wantPublished()
	if s := log.String(); !strings.Contains(s, "level=WARN") || strings.Contains(s, "a question") {
		t.Fatalf("logged %q, want a warning without the text", s)
	}
}

func TestACountHoldsNothingUp(t *testing.T) {
	f, _, _ := newCountsFixture(t, answer("done"))
	entered, gate := make(chan struct{}, 64), make(chan struct{})
	f.counter.onRequest = func(ctx context.Context) error {
		entered <- struct{}{}
		select {
		case <-gate:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	slow := f.written("slow")
	f.contextOf(slow)
	<-entered

	f.contextOf(slow)
	ref := f.start(Spec{ChatID: slow, Text: "more", RequestID: "r1"})
	if fin := f.finished(ref.RunID); fin.State != "done" {
		t.Fatalf("finished %+v", fin)
	}
	var chats []string
	for i := range 5 {
		id := f.written(fmt.Sprintf("chat %d", i))
		chats = append(chats, id)
		f.contextOf(id)
	}
	f.counter.forget()
	close(gate)
	f.idle()
	_, requests := f.counter.asks()
	var order []string
	for _, r := range requests {
		order = append(order, r.Messages[1].Parts[0].Text)
	}
	if want := []string{"chat 4", "chat 3", "chat 2", "chat 1"}; !slices.Equal(order, want) {
		t.Fatalf("counted %q, want the newest four %q", order, want)
	}
	if got := f.contextOf(chats[4]); len(got.Estimated) != 0 {
		t.Fatalf("estimated %q for the last chat, want nothing", got.Estimated)
	}
}

func TestACountEndsWithItsChatAndTheEngine(t *testing.T) {
	// counting is a chat whose request is being counted until the gate opens or the count is cancelled.
	counting := func(t *testing.T) (f *fixture, chatID string, gate chan struct{}, log *lockedBuffer) {
		t.Helper()
		f, _, log = newCountsFixture(t)
		entered := make(chan struct{}, 8)
		gate = make(chan struct{})
		f.counter.onRequest = func(ctx context.Context) error {
			entered <- struct{}{}
			select {
			case <-gate:
				return nil
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		chatID = f.written("hi")
		f.contextOf(chatID)
		<-entered
		return f, chatID, gate, log
	}

	t.Run("the chat is deleted", func(t *testing.T) {
		f, chatID, gate, log := counting(t)
		if err := f.eng.DeleteChat(bg, chatID); err != nil {
			t.Fatal(err)
		}
		close(gate)
		f.idle()
		f.wantPublished()
		if s := log.String(); strings.Contains(s, "level=WARN") {
			t.Fatalf("logged %q, want no warning", s)
		}
	})

	t.Run("the engine closes", func(t *testing.T) {
		f, chatID, _, log := counting(t)
		closed := make(chan struct{})
		go func() {
			f.eng.Close()
			close(closed)
		}()
		select {
		case <-closed:
		case <-time.After(5 * time.Second):
			t.Fatal("Close still waits for the count")
		}
		f.contextOf(chatID)
		f.idle() // nothing is counted after it
		f.wantPublished()
		if s := log.String(); strings.Contains(s, "level=WARN") {
			t.Fatalf("logged %q, want no warning", s)
		}
	})
}

func TestATemporaryChatsCountsStayInMemory(t *testing.T) {
	f, _, _ := newCountsFixture(t, answer("ok"))
	ref := f.start(Spec{Model: "m1", Text: "hi", RequestID: "r1", Temporary: true})
	f.finished(ref.RunID)
	want := f.settled(ref.ChatID, 2)
	f.idle()
	// rows is how many of the counts asked for so far are in the store.
	rows := func() int {
		t.Helper()
		texts, requests := f.counter.asks()
		var keys []store.CountKey
		for _, text := range texts {
			keys = append(keys, textKey(text))
		}
		for _, r := range requests {
			keys = append(keys, requestKey("", r))
		}
		kept, err := f.store.TokenCounts(bg, ref.ChatID, store.TokenFile{Model: "m1", Bytes: 1000, ModTime: 1}, keys)
		if err != nil || len(keys) == 0 {
			t.Fatalf("%d keys, %v", len(keys), err)
		}
		return len(kept)
	}
	if n := rows(); n != 0 {
		t.Fatalf("%d rows of a temporary chat, want none", n)
	}

	if _, err := f.store.Log().Append(bg, "chat:"+ref.ChatID, event.ChatTemporary{}); err != nil {
		t.Fatal(err)
	}
	f.published()
	f.contextOf(ref.ChatID)
	if got := f.exact(ref.ChatID, 2); got.Used != want.Used || got.Parts != want.Parts {
		t.Fatalf("context %+v once it was kept, want %+v", got, want)
	}
	if n := rows(); n != 2 {
		t.Fatalf("%d rows of the kept chat, want the system text's and the prompt's", n)
	}

	t.Run("a deleted one leaves nothing in memory", func(t *testing.T) {
		f, _, _ := newCountsFixture(t, answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "hi", RequestID: "r1", Temporary: true})
		f.finished(ref.RunID)
		f.settled(ref.ChatID, 2)
		if err := f.eng.DeleteChat(bg, ref.ChatID); err != nil {
			t.Fatal(err)
		}
		if _, ok := f.eng.memory.get(ref.ChatID, store.TokenFile{}, nil); ok {
			t.Fatal("counts of the deleted chat are still in memory")
		}
	})
}

func TestAnAnswerCountsOnlyWhatIsNew(t *testing.T) {
	for _, tc := range []struct {
		name    string
		options *event.ChatOptions
		turns   []providertest.Turn
		call    int // the second answer's
	}{
		{"plain text", nil, []providertest.Turn{answer("a1"), answer("a2")}, 2},
		{"the same web results", searchOn(), []providertest.Turn{answer(`["a"]`), answer("a1"), answer(`["a"]`), answer("a2")}, 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, _, _ := newCountsFixture(t)
			f.search = &fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}
			f.useManualTimers(tc.turns...)
			f.eng.counts.close() // so the background asks for nothing, and whatever is asked is the run's
			answered := f.model.holdCall(tc.call / 2)
			ref := f.start(Spec{Model: "m1", Text: "hi", RequestID: "r1", Options: tc.options})
			for f.entered() < tc.call/2 {
			}
			f.counter.forget()
			answered()
			f.finished(ref.RunID)

			release := f.model.holdCall(tc.call)
			second := f.start(Spec{ChatID: ref.ChatID, Text: "again", RequestID: "r2"})
			for f.entered() < tc.call {
			}
			// The first run counts its answer once it is stored, to see whether the chat has to be summarised.
			if texts, requests := f.counter.asks(); !slices.Equal(texts, []string{"a1", "again"}) || len(requests) != 0 {
				t.Fatalf("counted %q and %d requests, want the first answer and the new message", texts, len(requests))
			}
			release()
			f.finished(second.RunID)
			if !f.lastStats().BlocksCounted {
				t.Fatal("the answer's blocks are not counted")
			}
		})
	}
}

// newRunCountsFixture is newCountsFixture for what a run asks the counter for: nothing is counted in the background.
func newRunCountsFixture(t *testing.T, setup func(f *fixture), turns ...providertest.Turn) (*fixture, *lockedBuffer) {
	t.Helper()
	f, _, log := newCountsFixture(t)
	if setup != nil {
		setup(f)
	}
	f.useManualTimers(turns...)
	f.eng.counts.close()
	return f, log
}

// turnsOf writes n answered turns of two messages of size tokens by the estimate, and returns their texts.
func (f *fixture) turnsOf(chatID string, n, size int) []string {
	f.t.Helper()
	var texts []string
	for i := range n {
		q, a := long(fmt.Sprintf("q%d", i), size*7/2), long(fmt.Sprintf("a%d", i), size*7/2)
		f.appendAnswer(chatID, q, a, event.MessageStats{}, nil)
		texts = append(texts, q, a)
	}
	return texts
}

func TestCountsDecideTheMessage(t *testing.T) {
	for _, tc := range []struct {
		name            string
		estimate, count int
		code            string // "" = answered
	}{
		{"refused by its estimate, it counts less", 7000, 5000, ""},
		{"it fits by its estimate and counts too much", 5000, 6500, "message_too_long"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			text := long("m", tc.estimate*7/2)
			f, _ := newRunCountsFixture(t, func(f *fixture) {
				f.counter.rule = func(s string) int {
					if s == text {
						return tc.count
					}
					return 0
				}
			}, answer("ok"))
			_, fin := f.say("", text)
			if tc.code == "" {
				if fin.State != "done" || len(f.model.Requests()) != 1 {
					t.Fatalf("finished %+v after %d requests, want an answer", fin, len(f.model.Requests()))
				}
				return
			}
			if fin.Error == nil || fin.Error.Code != tc.code || len(f.model.Requests()) != 0 {
				t.Fatalf("finished %+v after %d requests, want %s and none", fin, len(f.model.Requests()), tc.code)
			}
		})
	}
}

func TestAFileThatCountsUnderHalfOfRoomIsWhole(t *testing.T) {
	text := long("notes", 14_000) // 4,000 by the estimate; half of Room is 3,072
	f, _ := newRunCountsFixture(t, func(f *fixture) {
		f.files = &fakeFiles{texts: map[string]string{"f1": text}}
		f.counter.rule = func(s string) int {
			if s == budget.FileBlock("f1.txt", text) {
				return 2500
			}
			return 0
		}
	}, answer("ok"))
	f.finished(f.start(Spec{Model: "m1", Text: "what is in it?", Attachments: []string{"f1"}, RequestID: "r1"}).RunID)
	if !strings.Contains(f.lastSent(0), text) || len(f.lastStats().SearchedFiles) != 0 {
		t.Fatalf("searched %q, sent %.80q; want the file whole", f.lastStats().SearchedFiles, f.lastSent(0))
	}
}

func TestCountsDecideTheSummary(t *testing.T) {
	// messages gives each message of a turn, "q0 www" or "a0 www", that count.
	messages := func(count int) func(string) int {
		return func(s string) int {
			if strings.HasSuffix(s, "ww") && !strings.Contains(s, "\n") {
				return count
			}
			return 0
		}
	}

	t.Run("over the trigger by the estimate and under it by the counts", func(t *testing.T) {
		f, _ := newRunCountsFixture(t, func(f *fixture) { f.counter.rule = messages(250) }, answer("ok"))
		chatID := f.newChat()
		f.turnsOf(chatID, 8, 400)
		if _, fin := f.say(chatID, "next"); fin.State != "done" || len(f.compactions()) != 0 {
			t.Fatalf("finished %+v with %d summaries, want none", fin, len(f.compactions()))
		}
	})

	t.Run("under it by the estimate and over it by the counts: the summary line has counts", func(t *testing.T) {
		f, _ := newRunCountsFixture(t, func(f *fixture) { f.counter.rule = messages(500) }, answer("PIECE"), answer("SUMMARY"), answer("ok"))
		chatID := f.newChat()
		texts := f.turnsOf(chatID, 5, 400)
		if _, fin := f.say(chatID, "next"); fin.State != "done" || len(f.storedOf("compaction.completed")) != 1 {
			t.Fatalf("finished %+v with %d summaries, want one", fin, len(f.storedOf("compaction.completed")))
		}
		before, after := 0, 0
		for _, text := range append(texts, systemPrompt(), "next") {
			before += f.tokens(text) + perMessageTokens
		}
		for _, m := range f.model.Requests()[2].Messages {
			after += f.tokens(m.Parts[0].Text) + perMessageTokens
		}
		c := decodeAs[event.CompactionCompleted](t, f.storedOf("compaction.completed")[0])
		if c.TokensBefore != before || c.TokensAfter != after {
			t.Fatalf("%d to %d tokens, want the counts %d to %d", c.TokensBefore, c.TokensAfter, before, after)
		}
	})

	t.Run("Compact now cuts its pieces by the counts", func(t *testing.T) {
		f, _ := newRunCountsFixture(t, func(f *fixture) { f.counter.rule = messages(800) }, answer("S1"), answer("S2"), answer("S3"))
		chatID := f.newChat()
		f.turnsOf(chatID, 6, 200) // the first eight messages are one piece by the estimate
		ref, err := f.eng.Compact(bg, chatID, "")
		if err != nil {
			t.Fatal(err)
		}
		if fin := f.finished(ref.RunID); fin.State != "done" || len(f.compactions()) != 3 {
			t.Fatalf("finished %+v with %d pieces, want 3", fin, len(f.compactions()))
		}
	})

	t.Run("the summary after an answer cuts its pieces by the counts", func(t *testing.T) {
		f, _ := newRunCountsFixture(t, func(f *fixture) {
			f.counter.rule = func(s string) int {
				switch {
				case strings.HasPrefix(s, "q0 "), strings.HasPrefix(s, "a0 "):
					return 1600
				case s == "the answer":
					return 300
				}
				return messages(370)(s)
			}
		}, answer("the answer"), answer("S1"), answer("S2"))
		chatID := f.newChat()
		f.turnsOf(chatID, 3, 100)
		if _, fin := f.say(chatID, "next"); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		if reqs := f.model.Requests(); len(reqs) != 3 || reqs[0].NoThinking || len(f.compactions()) != 2 {
			t.Fatalf("%d requests with %d pieces, want the answer and then 2", len(reqs), len(f.compactions()))
		}
	})
}

func TestImagesAreCountedBeforeAnAnswerOnlyWhenTheyCanDecide(t *testing.T) {
	for _, tc := range []struct {
		name   string
		size   int
		images int
	}{{"a large context", 65_536, 0}, {"a small one", contextSize, 2}} {
		t.Run(tc.name, func(t *testing.T) {
			f, _ := newRunCountsFixture(t, func(f *fixture) {
				f.size, f.vision = tc.size, true
				f.files = &fakeFiles{images: map[string]string{"i1": "a.png", "i2": "b.png"}}
			}, answer("ok"))
			release := f.model.holdCall(1)
			ref := f.start(Spec{Model: "m1", Text: "look", Attachments: []string{"i1", "i2"}, RequestID: "r1"})
			f.entered()
			_, requests := f.counter.asks()
			asked := 0
			for _, r := range requests {
				for _, p := range r.Messages[0].Parts {
					if p.Kind == provider.PartImage {
						asked++
					}
				}
			}
			release()
			f.finished(ref.RunID)
			if asked != tc.images {
				t.Fatalf("%d images counted before the answer, want %d", asked, tc.images)
			}
		})
	}
}

func TestAModelThatWentDuringTheSearchIsLoadedAgain(t *testing.T) {
	loads, gate := 0, make(chan struct{})
	res := hits("q", 2)
	f, log := newRunCountsFixture(t, func(f *fixture) {
		f.search = &fakeSearch{results: map[string][]web.Result{"a": res}, pages: pagesFor(res[0].URL), gate: gate}
		f.onLoad = func() error {
			if loads++; loads == 2 {
				f.size = 4096
				f.counter.setReady(true)
			}
			return nil
		}
	}, answer(`["a"]`), answer("ok"))
	ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
	f.untilReading(ref.RunID)
	f.counter.setReady(false) // another chat's model took its place
	close(gate)
	if fin := f.finished(ref.RunID); fin.State != "done" || loads != 2 {
		t.Fatalf("finished %+v after %d loads, want 2", fin, loads)
	}
	block := strings.TrimPrefix(f.lastSent(1), "user:hello\n\n")
	if s := f.lastStats(); s.ContextSize != 4096 || !s.BlocksCounted || s.SearchTokens != f.tokens(block) {
		t.Fatalf("stats %+v, want a size of 4096 and %d counted search tokens", s, f.tokens(block))
	}
	if s := log.String(); strings.Contains(s, "level=WARN") {
		t.Fatalf("logged %q, want no warning", s)
	}
}

func TestACountThatFailsBeforeAnAnswer(t *testing.T) {
	hang := func(ctx context.Context) error {
		<-ctx.Done()
		return ctx.Err()
	}
	// asking is a run that searches the web, so it has more than one round to count.
	asking := func(t *testing.T, timeout time.Duration, onTexts func(context.Context) error) (*fixture, Ref, *lockedBuffer) {
		t.Helper()
		f, log := newRunCountsFixture(t, func(f *fixture) {
			f.search = &fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}
			f.counter.onTexts = onTexts
		}, answer(`["a"]`), answer("ok"))
		setCountsTimeout(t, timeout)
		return f, f.start(Spec{Model: "m1", Text: "private words", RequestID: "r1", Options: searchOn()}), log
	}

	for _, tc := range []struct {
		name    string
		timeout time.Duration
		onTexts func(context.Context) error
	}{
		{"it fails", time.Minute, func(context.Context) error { return errors.New("tokenize answered 500") }},
		{"it hangs", 20 * time.Millisecond, hang},
	} {
		t.Run(tc.name+": the plan of the estimates, one warning, asked once", func(t *testing.T) {
			f, ref, log := asking(t, tc.timeout, tc.onTexts)
			if fin := f.finished(ref.RunID); fin.State != "done" {
				t.Fatalf("finished %+v", fin)
			}
			block := strings.TrimPrefix(f.lastSent(1), "user:private words\n\n")
			want := estimateOf(systemPrompt()) + estimateOf("private words\n\n"+block)
			if s := f.lastStats(); s.BlocksCounted || s.SearchTokens != budget.EstimateTokens(block) || s.PromptTokens != want {
				t.Errorf("stats %+v, want the estimates, %d in all", s, want)
			}
			if n := f.counter.batchesAsked(); n != 1 {
				t.Errorf("asked %d times, want once", n)
			}
			if s := log.String(); strings.Count(s, "level=WARN") != 1 || !strings.Contains(s, "prompt not counted") ||
				!strings.Contains(s, "run="+ref.RunID) || !strings.Contains(s, "chat="+ref.ChatID) || strings.Contains(s, "private") {
				t.Errorf("logged %q, want one warning with the run and the chat and no text", s)
			}
		})
	}

	t.Run("a stop while it counts gives no warning", func(t *testing.T) {
		counting := make(chan struct{}, 1)
		f, ref, log := asking(t, time.Minute, func(ctx context.Context) error {
			counting <- struct{}{}
			return hang(ctx)
		})
		select {
		case <-counting:
		case <-time.After(5 * time.Second):
			t.Fatal("nothing was counted")
		}
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		if s := f.runState(ref.RunID); s != "stopped" || len(f.model.Requests()) != 0 || f.counter.batchesAsked() != 1 {
			t.Errorf("state %s, %d requests, asked %d times", s, len(f.model.Requests()), f.counter.batchesAsked())
		}
		if s := log.String(); strings.Contains(s, "level=WARN") {
			t.Errorf("logged %q, want no warning", s)
		}
	})
}

func TestACountThatMakesAFileWhole(t *testing.T) {
	// withFile is a chat of one turn with a file of size tokens by the estimate that counts 2,500, its numbers read once.
	withFile := func(t *testing.T, size int, setup func(f *fixture), turns ...providertest.Turn) (f *fixture, chatID, text string) {
		t.Helper()
		f, _, _ = newCountsFixture(t)
		text = long("notes", size*7/2)
		f.files = &fakeFiles{texts: map[string]string{"f1": text}}
		f.counter.rule = func(s string) int {
			if s == budget.FileBlock("f1.txt", text) {
				return 2500
			}
			return 0
		}
		if setup != nil {
			setup(f)
		}
		f.useManualTimers(turns...)
		chatID = f.written("a question", event.Attachment{ID: "f1", Kind: "text", Name: "f1.txt"})
		if got := f.contextOf(chatID); !slices.Contains(got.Estimated, "used") || got.Parts.Files >= 2500 {
			t.Fatalf("first %+v, want an estimate with the file searched", got)
		}
		f.idle()
		return f, chatID, text
	}

	t.Run("one publish with the file whole, as the next send has it", func(t *testing.T) {
		f, chatID, text := withFile(t, 4000, nil, answer("more"))
		published := f.published()
		if len(published) != 1 || len(published[0].Estimated) != 0 || published[0].Parts.Files != 2500 {
			t.Fatalf("published %+v, want one without estimates and 2500 for the file", published)
		}
		f.say(chatID, "and now?")
		next := f.model.Requests()[0]
		next.Messages = next.Messages[:len(next.Messages)-1] // all but the new message
		if want := f.counter.requestTokens(next); published[0].Used != want || !strings.Contains(next.Messages[1].Parts[0].Text, text) {
			t.Fatalf("used %d, the next prompt starts with %d: %.80q", published[0].Used, want, next.Messages[1].Parts[0].Text)
		}
	})

	t.Run("without the model the file is exact and the total an estimate", func(t *testing.T) {
		f, chatID, _ := withFile(t, 4000, (*fixture).unload)
		published := f.published()
		if want := []string{"used", "messages"}; len(published) != 1 || published[0].Parts.Files != 2500 ||
			!slices.Equal(published[0].Estimated, want) {
			t.Fatalf("published %+v, want one with 2500 for the file and the estimates %q", published, want)
		}
		before := f.counter.batchesAsked()
		if got := f.contextOf(chatID); got.Used != published[0].Used || got.Parts != published[0].Parts {
			t.Fatalf("context %+v, want what was published, %+v", got, published[0])
		}
		f.idle()
		if n := f.counter.batchesAsked() - before; n != 0 {
			t.Fatalf("texts were counted %d times more", n)
		}
		f.wantPublished()
	})

	t.Run("a file far over Room is never asked for, and the rest is exact", func(t *testing.T) {
		f, chatID, text := withFile(t, 13_000, nil) // Room is 6,144
		if got := f.contextOf(chatID); len(got.Estimated) != 0 {
			t.Fatalf("estimated %q, want nothing", got.Estimated)
		}
		if texts, _ := f.counter.asks(); slices.ContainsFunc(texts, func(s string) bool { return strings.Contains(s, text) }) {
			t.Fatal("the file's text was counted")
		}
	})
}
