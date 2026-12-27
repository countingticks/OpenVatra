package run

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/store"
)

// countingViews counts the reads of a chat.
type countingViews struct {
	Views
	reads int
}

func (c *countingViews) Chat(ctx context.Context, id string) (store.ChatRow, int64, error) {
	c.reads++
	return c.Views.Chat(ctx, id)
}

func (c *countingViews) Transcript(ctx context.Context, id string) ([]store.MessageRow, []store.RunRow, int64, error) {
	c.reads++
	return c.Views.Transcript(ctx, id)
}

// newRefreshFixture is a fixture whose engine refreshes only on fire, and what that engine logs.
func newRefreshFixture(t *testing.T, turns ...providertest.Turn) (*fixture, *manualTimers, *bytes.Buffer) {
	t.Helper()
	f := newFixture(t)
	log := &bytes.Buffer{}
	f.logger = slog.New(slog.NewTextHandler(log, nil))
	return f, f.useManualTimers(turns...), log
}

// published is the chat.context events since the last call, read without waiting.
func (f *fixture) published() []event.ChatContext {
	f.t.Helper()
	var out []event.ChatContext
	for {
		select {
		case e := <-f.events:
			if e.Type == "chat.context" {
				out = append(out, decodeAs[event.ChatContext](f.t, e))
			}
		default:
			return out
		}
	}
}

// wantPublished checks that since the last look exactly the chats' numbers were published, each once, in any order.
func (f *fixture) wantPublished(chats ...string) {
	f.t.Helper()
	var got []string
	for _, c := range f.published() {
		got = append(got, c.ChatID)
	}
	slices.Sort(got)
	want := slices.Sorted(slices.Values(chats))
	if !slices.Equal(got, want) {
		f.t.Fatalf("published %d chats %q, want %d: %q", len(got), got, len(want), want)
	}
}

// newChatWith is an empty chat on model m1 with more events.
func (f *fixture) newChatWith(payloads ...event.Payload) string {
	f.t.Helper()
	id := f.newChat()
	if _, err := f.store.Log().Append(bg, "chat:"+id, payloads...); err != nil {
		f.t.Fatal(err)
	}
	return id
}

func withPersona(name string) event.ChatOptions {
	o := event.DefaultChatOptions()
	o.Persona = name
	return o
}

func TestModelsChanged(t *testing.T) {
	t.Run("another size or vision is published, no difference reads nothing", func(t *testing.T) {
		f := newFixture(t)
		views := &countingViews{Views: f.store}
		f.views = views
		m := f.useManualTimers()
		chatID := f.newChat()
		first, err := f.eng.ContextUse(bg, chatID)
		if err != nil {
			t.Fatal(err)
		}

		f.size = 4096
		f.eng.ModelsChanged()
		m.fire()
		got := f.published()
		if len(got) != 1 || got[0].ChatID != chatID || got[0].Size != 4096 || got[0].Rev <= first.Rev {
			t.Fatalf("published %+v, want the size 4096 and a rev over %d", got, first.Rev)
		}

		f.vision = true
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished(chatID)

		views.reads = 0
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished()
		if views.reads != 0 {
			t.Fatalf("%d reads with nothing changed, want none", views.reads)
		}
	})

	t.Run("only the chats of the model that changed", func(t *testing.T) {
		f, m, _ := newRefreshFixture(t)
		first, second := f.newChat(), f.newChatWith(event.ChatModel{Model: "m2"})
		f.contextOf(first)
		f.contextOf(second)
		f.sizes = map[string]int{"m2": 4096}
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished(second)
	})

	t.Run("a chat only read since the engine started", func(t *testing.T) {
		f, m, _ := newRefreshFixture(t)
		chatID := f.newChat()
		f.eng.PublishContext(bg, chatID)
		f.eng.Close()
		f.newEngine()
		f.contextOf(chatID)
		f.published()
		f.size = 4096
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished(chatID)
	})

	t.Run("a model that can't be asked is logged and tried again", func(t *testing.T) {
		f, m, log := newRefreshFixture(t)
		first, second := f.newChat(), f.newChatWith(event.ChatModel{Model: "m2"})
		f.contextOf(first)
		f.contextOf(second)
		f.size = 4096
		f.modelErrs["m1"] = errors.New("models folder is busy")
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished(second)
		if got := log.String(); !strings.Contains(got, "level=WARN") || !strings.Contains(got, "model=m1") {
			t.Fatalf("logged %q, want a warning with m1", got)
		}

		delete(f.modelErrs, "m1")
		f.eng.ModelsChanged()
		m.fire()
		f.wantPublished(first)
	})

	t.Run("a chat being answered keeps its plan's numbers", func(t *testing.T) {
		f, m, _ := newRefreshFixture(t, answer("a1"), answer("a2"))
		release := f.model.holdCall(1)
		ref := f.send("hi", "r1")
		f.entered()
		f.start(Spec{ChatID: ref.ChatID, Text: "a queued message", RequestID: "r2"}) // the next prompt would have it
		before, ok := f.retainedContext(ref.ChatID)
		if !ok {
			t.Fatal("nothing retained while it is answered")
		}
		f.published()
		f.size = 4096 // no engine goroutine reads it while the call is held
		f.eng.ModelsChanged()
		m.fire()
		got := f.published()
		if len(got) != 1 || got[0].Used != before.Used || got[0].Parts != before.Parts || got[0].Size != 4096 {
			t.Fatalf("published %+v, want %+v with the size 4096", got, before)
		}
		release()
		f.finished(ref.RunID)
	})
}

func TestRefreshKeepsTheChatsShownMostRecently(t *testing.T) {
	f, m, _ := newRefreshFixture(t)
	chats := make([]string, 34)
	for i := range chats {
		chats[i] = f.newChat()
	}
	for _, id := range chats[:33] {
		f.contextOf(id)
	}
	f.eng.InstructionsChanged()
	m.fire()
	f.wantPublished(chats[1:33]...)

	// The refresh above changed no order, so chats[1] is the least recent until it is read again; then chats[2] is.
	f.contextOf(chats[1])
	f.contextOf(chats[33])
	f.eng.InstructionsChanged()
	m.fire()
	f.wantPublished(append(slices.Clone(chats[3:34]), chats[1])...)
}

func TestProjectChangedAndPersonaChangedPublishTheirChats(t *testing.T) {
	f, m, _ := newRefreshFixture(t)
	trip, work := f.seedProject("Be brief."), store.NewID()
	if _, err := f.store.Log().Append(bg, "project:"+work, event.ProjectCreated{Name: "Work"}); err != nil {
		t.Fatal(err)
	}
	inTrip, inWork := f.newChatWith(event.ChatProject{ProjectID: trip}), f.newChatWith(event.ChatProject{ProjectID: work})
	pirate, plain := f.newChatWith(withPersona("pirate")), f.newChat()
	for _, id := range []string{inTrip, inWork, pirate, plain} {
		f.contextOf(id)
	}
	f.eng.ProjectChanged(trip)
	m.fire()
	f.wantPublished(inTrip)
	f.eng.PersonaChanged("pirate")
	m.fire()
	f.wantPublished(pirate)
}

func TestChangesTogetherPublishEachChatOnce(t *testing.T) {
	f, m, _ := newRefreshFixture(t)
	project := f.seedProject("")
	chatID := f.newChatWith(event.ChatProject{ProjectID: project}, withPersona("pirate"))
	other := f.newChat()
	f.contextOf(chatID)
	f.contextOf(other)
	f.size = 4096
	for range 3 {
		f.eng.ModelsChanged()
		f.eng.InstructionsChanged()
		f.eng.ProjectChanged(project)
		f.eng.PersonaChanged("pirate")
	}
	if n := len(m.timers); n != 1 {
		t.Fatalf("%d timers armed, want 1", n)
	}
	m.fire()
	f.wantPublished(chatID, other)
}

func TestRefreshForgetsADeletedChat(t *testing.T) {
	for name, remove := range map[string]func(f *fixture, id string) error{
		"deleted":                          func(f *fixture, id string) error { return f.eng.DeleteChat(bg, id) },
		"deleted behind the engine's back": func(f *fixture, id string) error { return f.store.DeleteChat(bg, id) },
	} {
		t.Run(name, func(t *testing.T) {
			f, m, log := newRefreshFixture(t)
			chatID := f.newChat()
			f.contextOf(chatID)
			f.size = 4096
			f.eng.ModelsChanged()
			f.eng.InstructionsChanged()
			if err := remove(f, chatID); err != nil {
				t.Fatal(err)
			}
			m.fire()
			f.wantPublished()
			if got := log.String(); strings.Contains(got, "level=WARN") {
				t.Fatalf("logged %q, want no warning", got)
			}
		})
	}
}

func TestCloseEndsTheRefresh(t *testing.T) {
	f, m, _ := newRefreshFixture(t)
	f.contextOf(f.newChat())
	f.contextOf(f.newChat())
	entered, gate := make(chan struct{}), make(chan struct{})
	f.onModel(func() {
		close(entered)
		<-gate
	})
	f.size = 4096
	f.eng.ModelsChanged()
	go m.fire()
	<-entered

	closed := make(chan struct{})
	go func() {
		f.eng.Close()
		close(closed)
	}()
	waitUntil(t, f.eng.refresher.isClosed)
	select {
	case <-closed:
		t.Fatal("Close returned while a pass was running")
	default:
	}
	close(gate)
	<-closed
	if n := len(f.published()); n != 1 {
		t.Fatalf("%d chats published, want the one the pass was at", n)
	}

	f.eng.ModelsChanged()
	f.eng.InstructionsChanged()
	f.eng.ProjectChanged("p1")
	f.eng.PersonaChanged("pirate")
	if n := len(m.timers); n != 1 {
		t.Fatalf("%d timers armed after Close, want only the one before it", n)
	}
}
