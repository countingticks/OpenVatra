package budget

import (
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/rag"
)

// counted is a tokenizer of the tests: a token is a character, so no count is the estimate.
func counted(texts ...string) map[string]int {
	out := map[string]int{}
	for _, t := range texts {
		out[t] = len(t)
	}
	return out
}

// addUp is the sum of the parts that make a prompt's size.
func addUp(p Parts) int { return p.System + p.Messages + p.Search + p.Files }

func TestMeasure(t *testing.T) {
	w := NewWindow(8192)
	const query = "boiler serial number"
	passage := func(id string) []rag.Passage {
		return []rag.Passage{{DocID: id, Name: id + ".txt", Text: "The boiler serial number of " + id, Match: true}}
	}
	turn := []Message{msg(1, "user", "aaaa"), msg(2, "assistant", "bbbb")}
	a, b := File{ID: "a", Name: "a.txt", Text: "alpha"}, File{ID: "b", Name: "b.txt", Text: "beta"}

	for _, c := range []struct {
		name    string
		in      Input
		verdict Verdict
		parts   []string // the parts above 0, in the contract's order
	}{
		{"a plain chat", Input{Fixed: "SYS", Messages: append(slices.Clone(turn), msg(3, "user", "cccc"))}, Send,
			[]string{"system", "messages"}},
		{"a chat after a known answer", Input{Fixed: "SYS", Known: Known{PromptTokens: 300, Seq: 2},
			Messages: append(slices.Clone(turn), msg(3, "user", "cccc"))}, Send, []string{"system", "messages"}},
		{"files", Input{Fixed: "SYS", Messages: []Message{withFiles(msg(1, "user", "aaaa"), a, b), msg(2, "assistant", "bbbb"),
			withFiles(msg(3, "user", "cccc"), a)}}, Send, []string{"system", "messages", "files"}},
		{"a searched file", Input{Fixed: "SYS", Passages: passage("big"),
			Messages: []Message{withFiles(msg(1, "user", query), File{ID: "big", Name: "big.txt", Text: words(w.Room)})}}, Send,
			[]string{"system", "messages", "files"}},
		{"two images", Input{Fixed: "SYS", Vision: true, Messages: []Message{withImages(msg(1, "user", "look"), "x.png", "y.png")}},
			Send, []string{"system", "messages", "files"}},
		{"a search with passages and recall", Input{Fixed: "SYS", Summary: &Summary{Text: "x"}, Search: "Web results of the boiler",
			Earlier:  []Message{msg(1, "user", "The boiler serial number is KX4471")},
			Messages: []Message{msg(2, "user", query)}, Passages: passage("own"), Project: passage("law")}, Send,
			[]string{"system", "messages", "search", "files"}},
		{"a summary", Input{Fixed: "SYS", Summary: &Summary{Text: "what was said"}, Messages: turn}, Send,
			[]string{"system", "messages"}},
		{"a compact verdict", Input{Fixed: "SYS", Messages: chat(4, 800)}, Compact, []string{"system", "messages"}},
		{"a refuse verdict", Input{Fixed: "SYS", Search: "Web results",
			Messages: []Message{withFiles(msg(1, "user", words(w.Room+1)), a)}}, Refuse, []string{"system", "messages", "search", "files"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			p := Assemble(c.in, w)
			if p.Verdict != c.verdict {
				t.Fatalf("verdict %d, want %d", p.Verdict, c.verdict)
			}
			measure := func(state string, counts Counts, estimated ...string) Measured {
				t.Helper()
				m := p.Measure(counts)
				if addUp(m.Parts) != m.Tokens || m.Parts.Messages < 0 || m.Parts.MessageCount != p.Parts.MessageCount {
					t.Errorf("%s: %+v don't add up to %d", state, m.Parts, m.Tokens)
				}
				if !slices.Equal(m.Estimated, estimated) {
					t.Errorf("%s: estimated %q, want %q", state, m.Estimated, estimated)
				}
				return m
			}
			without := func(part string) []string {
				return slices.DeleteFunc(slices.Clone(c.parts), func(s string) bool { return s == part })
			}

			if m := measure("nothing", Counts{}, append([]string{"used"}, c.parts...)...); m.Tokens != p.Tokens || m.Parts != p.Parts {
				t.Errorf("nothing counted: %d %+v, want the plan's %d %+v", m.Tokens, m.Parts, p.Tokens, p.Parts)
			}
			if m := measure("the fixed prompt", Counts{Texts: counted("SYS")}, append([]string{"used"}, without("system")...)...); m.Parts.System != 3 {
				t.Errorf("system %d, want 3", m.Parts.System)
			}

			all := Counts{Texts: counted(p.Texts()...), Images: map[string]int{}}
			for _, img := range p.Images() {
				all.Images[img.ID] = 100
			}
			texts := measure("every text but the messages'", all, "used", "messages")
			all.Total = 90_000
			if m := measure("the total", Counts{Total: all.Total}, c.parts...); m.Tokens != all.Total {
				t.Errorf("tokens %d, want the total %d", m.Tokens, all.Total)
			}
			m := measure("everything", all)
			if m.Tokens != all.Total {
				t.Errorf("tokens %d, want the total %d", m.Tokens, all.Total)
			}
			want := texts.Parts // the same counts, but for what is left for the messages
			want.Messages = m.Parts.Messages
			if m.Parts != want {
				t.Errorf("parts %+v, want %+v", m.Parts, want)
			}
		})
	}

	t.Run("a part is the sum of its counted pieces", func(t *testing.T) {
		in := Input{Fixed: "SYS", Vision: true, Search: "Web results", Passages: passage("own"), Project: passage("law"),
			Messages: []Message{withImages(withFiles(msg(1, "user", query), a), "x.png", "y.png")}}
		p := Assemble(in, w)
		m := p.Measure(Counts{Texts: counted(p.Texts()...), Images: map[string]int{"x": 70, "y": 900}, Total: 5000})
		want := Parts{System: 3, Search: len("Web results"), Passages: len(p.Blocks.Files), Project: len(p.Blocks.Project), MessageCount: 1}
		want.Files = len(FileBlock("a.txt", "alpha")) + want.Passages + want.Project + 970
		want.Messages = 5000 - want.System - want.Search - want.Files
		if m.Parts != want {
			t.Fatalf("parts %+v, want %+v", m.Parts, want)
		}
	})

	t.Run("estimates that don't fit the total are shrunk by one factor, counted parts stay", func(t *testing.T) {
		system, search := words(100), words(500)
		file := words(294) // its block, name and fences included, is estimated at 300
		in := Input{Fixed: system, Search: search, Messages: []Message{withFiles(msg(1, "user", ""), File{ID: "f", Name: "f", Text: file})}}
		p := Assemble(in, w)
		if p.Parts.Search != 500 || p.Parts.Files != 300 {
			t.Fatalf("estimates %+v, want 500 for the search and 300 for the file", p.Parts)
		}
		m := p.Measure(Counts{Texts: map[string]int{system: 100}, Total: 500})
		if want := (Parts{System: 100, Search: 250, Files: 150, MessageCount: 1}); m.Tokens != 500 || m.Parts != want {
			t.Fatalf("%d %+v, want 500 %+v", m.Tokens, m.Parts, want)
		}
		if want := []string{"search", "files"}; !slices.Equal(m.Estimated, want) {
			t.Fatalf("estimated %q, want %q", m.Estimated, want)
		}
	})

	t.Run("a known size and the counted answer after it", func(t *testing.T) {
		p := Assemble(Input{Fixed: "SYS", Messages: turn, Known: Known{PromptTokens: 1000, Seq: 2}}, w)
		if m := p.Measure(Counts{Texts: map[string]int{"bbbb": 40}}); m.Tokens != 1000+40+8 {
			t.Fatalf("tokens %d, want 1048", m.Tokens)
		}
	})

	t.Run("without a known size every counted text is in the sum", func(t *testing.T) {
		p := Assemble(Input{Fixed: "SYS", Summary: &Summary{Text: "said"}, Messages: turn}, w)
		counts := counted(append(p.Texts(), p.MessageTexts()...)...)
		if m, want := p.Measure(Counts{Texts: counts}), len(p.Prompt[0].Parts[0].Text)+4+4+3*8; m.Tokens != want {
			t.Fatalf("tokens %d, want %d", m.Tokens, want)
		}
	})

	t.Run("a sum smaller than its parts is raised to them", func(t *testing.T) {
		in := Input{Fixed: "SYS", Known: Known{PromptTokens: 10, Seq: 2},
			Messages: []Message{withFiles(msg(1, "user", "aaaa"), File{ID: "f", Name: "f", Text: words(500)}), msg(2, "assistant", "bbbb")}}
		p := Assemble(in, w)
		m := p.Measure(Counts{})
		if addUp(p.Parts) == p.Tokens || m.Tokens != p.Parts.System+p.Parts.Files || m.Parts.Messages != 0 {
			t.Fatalf("%d %+v from the plan's %d %+v", m.Tokens, m.Parts, p.Tokens, p.Parts)
		}
	})
}

func TestPlanPrompt(t *testing.T) {
	w := NewWindow(8192)
	for name, c := range map[string]struct {
		in      Input
		verdict Verdict
	}{
		"send":    {Input{Fixed: "SYS", Search: "Web results", Messages: chat(1, 10)[:1]}, Send},
		"compact": {Input{Fixed: "SYS", Messages: chat(4, 800)}, Compact},
		"refuse":  {Input{Fixed: "SYS", Messages: []Message{msg(1, "user", words(w.Room+1))}}, Refuse},
	} {
		t.Run(name, func(t *testing.T) {
			p := Assemble(c.in, w)
			if p.Verdict != c.verdict || len(p.Prompt) != len(c.in.Messages)+1 || p.Prompt[0].Role != "system" ||
				p.Prompt[0].Parts[0].Text != "SYS" || !strings.HasPrefix(p.Prompt[1].Parts[0].Text, "www") {
				t.Fatalf("verdict %d, prompt of %d messages", p.Verdict, len(p.Prompt))
			}
			if c.verdict == Send && !reflect.DeepEqual(p.Prompt, p.Request.Messages) {
				t.Fatalf("prompt %+v, want the request's %+v", p.Prompt, p.Request.Messages)
			}
		})
	}
}
