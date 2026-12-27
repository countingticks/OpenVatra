package budget

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/event"
)

const serial = "The boiler serial number is KX4471."

func TestRecall(t *testing.T) {
	const query = "boiler serial number"
	fact := []Message{msg(1, "user", serial)}
	old := []Message{msg(1, "user", "The boiler is old.")}
	ranked := []Message{
		msg(1, "user", "boiler serial alder birch"),
		msg(2, "user", "boiler serial number turda"),
		msg(3, "user", "boiler serial number maple"),
		msg(4, "user", "boiler serial turda cedar"),
	}
	same := []Message{
		msg(1, "user", serial), msg(2, "assistant", serial), msg(3, "assistant", serial), msg(4, "assistant", serial),
	}
	long := "boiler serial number " + strings.Repeat("w", 879) // 900 characters
	sizes := []Message{msg(1, "user", long), msg(2, "user", "The boiler serial is short.")}
	retracted, failed := msg(1, "user", serial), msg(2, "assistant", serial)
	retracted.Retracted, failed.Failed = true, true
	unsent := []Message{retracted, failed, msg(3, "tool", serial), reasoned(4, "", serial)}

	cases := []struct {
		name    string
		query   string
		earlier []Message
		limit   int
		want    []string
	}{
		{"a matching message is one labelled passage", query, fact, 1000, []string{"User: " + serial}},
		{"one of three terms is not enough", query, old, 1000, nil},
		{"one term of a one-term query is enough", "boiler", old, 1000, []string{"User: The boiler is old."}},
		{"only stop words", "what is it?", fact, 1000, nil},
		{"an empty query", "", fact, 1000, nil},
		{"no room", query, fact, 0, nil},
		{"the best three, in conversation order", "boiler serial number turda", ranked, 1000, []string{
			"User: boiler serial number turda", "User: boiler serial number maple", "User: boiler serial turda cedar",
		}},
		{"a tie goes to the later one", query, same, 1000, []string{
			"Assistant: " + serial, "Assistant: " + serial, "Assistant: " + serial,
		}},
		{"a passage that does not fit is skipped", query, sizes, 100, []string{"User: The boiler serial is short."}},
		{"unsent and tool messages never match", query, unsent, 1000, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := Recall(c.query, c.earlier, c.limit); !slices.Equal(got, c.want) || (c.want == nil && got != nil) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}

	t.Run("the block never costs more than the limit", func(t *testing.T) {
		var earlier []Message
		for i := range 6 {
			earlier = append(earlier, msg(int64(i+1), "user", "boiler serial number "+strings.Repeat("w", 40*(i+1))))
		}
		for limit := 1; limit <= 300; limit++ {
			if cost := EstimateTokens(recallBlock(Recall(query, earlier, limit))); cost > limit {
				t.Fatalf("limit %d: the block costs %d", limit, cost)
			}
		}
	})

	t.Run("a message's file and image are not part of its passage", func(t *testing.T) {
		m := withImages(withFiles(msg(1, "user", serial), File{Name: "a.txt", Text: "filesecret"}), "photo.png")
		if got := Recall(query, []Message{m}, 1000); !slices.Equal(got, []string{"User: " + serial}) {
			t.Fatalf("got %q", got)
		}
	})

	t.Run("a match in a quote is returned as a blockquote", func(t *testing.T) {
		got := Recall(query, []Message{quoted(1, "And this?", serial)}, 1000)
		if len(got) != 1 || !strings.HasPrefix(got[0], "User: > "+serial) {
			t.Fatalf("got %q", got)
		}
	})

	t.Run("a long message gives the passage that matches", func(t *testing.T) {
		text := strings.Repeat("Filler words go here today. ", 107) + serial
		got := Recall(query, []Message{msg(1, "user", text)}, 1500)
		if len(got) != 1 || utf8.RuneCountInString(got[0]) >= 2000 || !strings.Contains(got[0], serial) {
			t.Fatalf("got %d passages: %q", len(got), got)
		}
	})

	t.Run("a message's prompt is not part of its passage", func(t *testing.T) {
		m := prompted(1, serial, event.UsedPrompt{Name: "summary", Text: "Mention the quokka."})
		if got := Recall(query, []Message{m}, 1000); !slices.Equal(got, []string{"User: " + serial}) {
			t.Fatalf("got %q", got)
		}
		if got := Recall("quokka", []Message{m}, 1000); got != nil {
			t.Fatalf("found by the prompt's text: %q", got)
		}
		if got := event.PromptsOf(m.Parts); len(got) != 1 || got[0].Name != "summary" {
			t.Fatalf("parts = %+v", m.Parts)
		}
	})

	t.Run("no passages make no block", func(t *testing.T) {
		if got := recallBlock(nil); got != "" {
			t.Fatalf("got %q", got)
		}
	})
}
