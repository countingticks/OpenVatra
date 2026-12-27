package run

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
)

// counted is what waitFor has read of the live answer on runID's stream, as lines: the end of its text, then its
// tokens as thinking/text.
func (f *fixture) counted(runID string) []string {
	f.t.Helper()
	var out []string
	for _, e := range f.seen {
		if e.Stream != "run:"+runID {
			continue
		}
		switch e.Type {
		case "message.delta":
			d := decodeAs[event.MessageDelta](f.t, e)
			out = append(out, fmt.Sprintf("message %s %d/%d", d.Text, d.ThinkingTokens, d.AnswerTokens))
		case "reasoning.delta":
			d := decodeAs[event.ReasoningDelta](f.t, e)
			out = append(out, fmt.Sprintf("reasoning %s %d/%d", d.Text, d.ThinkingTokens, d.AnswerTokens))
		case "message.partial":
			p := decodeAs[event.MessagePartial](f.t, e)
			out = append(out, fmt.Sprintf("partial %d/%d", p.ThinkingTokens, p.AnswerTokens))
		}
	}
	return out
}

func TestAnswerTokens(t *testing.T) {
	for _, tc := range []struct {
		name string
		turn providertest.Turn
		want []string
	}{
		{"the thinking ends one token before the first text",
			providertest.Turn{Reasoning: []string{"r1", "r2", "r3"}, Text: []string{"a", "b"}, Tokens: []int{4, 5, 6, 8, 9}},
			[]string{"reasoning r1 4/0", "reasoning r2r3 6/0", "message a 7/1", "message b 7/2"}},
		{"an answer without thinking is all text",
			providertest.Turn{Text: []string{"a", "b", "c"}, Tokens: []int{1, 2, 3}},
			[]string{"message a 0/1", "message bc 0/3"}},
		{"without thinking, tokens before the first text are its own",
			providertest.Turn{Text: []string{"a", "b"}, Tokens: []int{3, 4}},
			[]string{"message a 0/3", "message b 0/4"}},
		{"a delta without a number ends the counting",
			providertest.Turn{Reasoning: []string{"r1"}, Text: []string{"a", "b", "c", "d"}, Tokens: []int{4, 6, 7, 0, 9}},
			[]string{"reasoning r1 4/0", "message a 5/1", "message bcd 0/0"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			f.useManualTimers(tc.turn) // the timer never fires: what waits goes out at the end
			ref := f.send("hi", "req-1")
			f.finished(ref.RunID)
			if got := f.counted(ref.RunID); !slices.Equal(got, tc.want) {
				t.Fatalf("counted %q, want %q", got, tc.want)
			}
		})
	}

	t.Run("a batch that the timer sends carries its last delta's numbers", func(t *testing.T) {
		f := newFixture(t)
		m := f.useManualTimers(providertest.Turn{Text: []string{"a", "b"}, Tokens: []int{1, 4}, Hang: true})
		ref := f.send("hi", "req-1")
		f.waitFor("message.delta", ref.RunID)
		m.waitArmed(t)
		m.fire()
		if d := decodeAs[event.MessageDelta](t, f.waitFor("message.delta", ref.RunID)); d.Text != "b" || d.AnswerTokens != 4 {
			t.Fatalf("fired delta %+v", d)
		}
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("an answer without numbers has no token fields", func(t *testing.T) {
		f := newFixture(t, providertest.Turn{Reasoning: []string{"hm"}, Text: []string{"a"}, Hang: true})
		ref := f.send("hi", "req-1")
		f.waitFor("message.delta", ref.RunID)
		events := append(f.seenOf("reasoning.delta", ref.RunID), f.seenOf("message.delta", ref.RunID)...)
		events = append(events, f.eng.Partials(event.Filter{})...)
		if len(events) != 3 {
			t.Fatalf("%d events", len(events))
		}
		for _, e := range events {
			if strings.Contains(string(e.Data), "Tokens") {
				t.Errorf("%s has %s", e.Type, e.Data)
			}
		}
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
	})
}
