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

// addUp is the sum of the parts that make a plan's size.
func addUp(p Parts) int { return p.System + p.Messages + p.Search + p.Files }

// addUpAll is the sum of the parts that make a measured prompt's size.
func addUpAll(p PromptParts) int {
	return p.System + p.Instructions + p.Summary + p.Messages + p.Files + p.Images + p.Search + p.Passages
}

// given is the user's instructions as a fixed prompt holds them.
const given = "\n\n# Instructions from the user\nBe brief."

func TestMeasure(t *testing.T) {
	w := NewWindow(8192)
	const query = "boiler serial number"
	passage := func(id string) []rag.Passage {
		return []rag.Passage{{DocID: id, Name: id + ".txt", Text: "The boiler serial number of " + id, Match: true}}
	}
	earlier := []Message{msg(1, "user", "The boiler serial number is KX4471")}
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
			[]string{"system", "messages", "files", "passages"}},
		{"two images", Input{Fixed: "SYS", Vision: true, Messages: []Message{withImages(msg(1, "user", "look"), "x.png", "y.png")}},
			Send, []string{"system", "messages", "images"}},
		{"a search with passages and recall", Input{Fixed: "SYS", Summary: &Summary{Text: "x"}, Search: "Web results of the boiler",
			Earlier: earlier, Messages: []Message{msg(2, "user", query)}, Passages: passage("own"), Project: passage("law")}, Send,
			[]string{"system", "summary", "messages", "search", "passages"}},
		{"a summary", Input{Fixed: "SYS", Summary: &Summary{Text: "what was said"}, Messages: turn}, Send,
			[]string{"system", "summary", "messages"}},
		{"instructions", Input{Fixed: "SYS" + given, Instructions: given, Messages: turn}, Send,
			[]string{"system", "instructions", "messages"}},
		{"instructions followed by file names", Input{Fixed: "SYS" + given + "\n\nnames", Instructions: given, Messages: turn}, Send,
			[]string{"system", "instructions", "messages"}},
		{"everything in one prompt", Input{Fixed: "SYS" + given, Instructions: given, Summary: &Summary{Text: "what was said"},
			Earlier: earlier, Messages: []Message{withImages(withFiles(msg(2, "user", query), a), "x.png")}, Vision: true,
			Search: "Web results of the boiler", Passages: passage("own"), Project: passage("law")}, Send,
			[]string{"system", "instructions", "summary", "messages", "files", "images", "search", "passages"}},
		{"a compact verdict", Input{Fixed: "SYS", Messages: chat(4, 800)}, Compact, []string{"system", "messages"}},
		{"a refuse verdict", Input{Fixed: "SYS", Search: "Web results",
			Messages: []Message{withFiles(msg(1, "user", words(w.Room+1)), a)}}, Refuse, []string{"system", "messages", "files", "search"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			p := Assemble(c.in, w)
			if p.Verdict != c.verdict {
				t.Fatalf("verdict %d, want %d", p.Verdict, c.verdict)
			}
			measure := func(state string, counts Counts, estimated ...string) Measured {
				t.Helper()
				m := p.Measure(counts)
				if addUpAll(m.Parts) != m.Tokens || m.Parts.Messages < 0 || m.Parts.MessageCount != p.Parts.MessageCount {
					t.Errorf("%s: %+v don't add up to %d", state, m.Parts, m.Tokens)
				}
				if !slices.Equal(m.Estimated, estimated) {
					t.Errorf("%s: estimated %q, want %q", state, m.Estimated, estimated)
				}
				return m
			}

			if m := measure("nothing", Counts{}, append([]string{"used"}, c.parts...)...); m.Tokens != p.Tokens {
				t.Errorf("nothing counted: %d tokens, want the plan's %d", m.Tokens, p.Tokens)
			}
			// The fixed prompt's count leaves nothing to estimate of the system part, unless instructions are in it.
			guessed := slices.DeleteFunc(slices.Clone(c.parts), func(s string) bool { return s == "system" && c.in.Instructions == "" })
			m := measure("the fixed prompt", Counts{Texts: counted(c.in.Fixed)}, append([]string{"used"}, guessed...)...)
			if got := m.Parts.System + m.Parts.Instructions; got != len(c.in.Fixed) {
				t.Errorf("system and instructions %d, want %d", got, len(c.in.Fixed))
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
			m = measure("everything", all)
			if m.Tokens != all.Total {
				t.Errorf("tokens %d, want the total %d", m.Tokens, all.Total)
			}
			want := texts.Parts // the same counts, but for what is left for the messages
			want.Messages = m.Parts.Messages
			if m.Parts != want {
				t.Errorf("parts %+v, want %+v", m.Parts, want)
			}
			if b := p.Blocks; m.Parts.Passages != len(b.Files)+len(b.Project)+len(b.Recall) {
				t.Errorf("passages %d, want the sum of %+v", m.Parts.Passages, b)
			} else if c.in.Earlier != nil && (b.Files == "" || b.Project == "" || b.Recall == "") {
				t.Errorf("blocks %+v, want all three kinds of passages", b)
			}
		})
	}

	t.Run("instructions and the rest of the fixed prompt", func(t *testing.T) {
		long := words(100)
		for _, c := range []struct {
			name                 string
			fixed                string
			counted              []string
			system, instructions int
			estimated            []string // of the two
		}{
			{"both counted", "SYS" + given, []string{"SYS" + given, given}, 3, len(given), nil},
			{"file names after them", "SYS" + given + "\n\nnames", []string{"SYS" + given + "\n\nnames", given}, 10, len(given), nil},
			{"the instructions not counted", "SYS" + given, []string{"SYS" + given}, 3 + len(given) - EstimateTokens(given),
				EstimateTokens(given), []string{"system", "instructions"}},
			{"the fixed prompt not counted", long + given, []string{given}, EstimateTokens(long+given) + perMessageTokens - len(given),
				len(given), []string{"system"}},
			{"their count is more than the estimate of the whole", "SYS" + given, []string{given}, 0,
				EstimateTokens("SYS"+given) + perMessageTokens, []string{"instructions"}},
		} {
			t.Run(c.name, func(t *testing.T) {
				p := Assemble(Input{Fixed: c.fixed, Instructions: given, Messages: turn}, w)
				m := p.Measure(Counts{Texts: counted(c.counted...)})
				if m.Parts.System != c.system || m.Parts.Instructions != c.instructions || addUpAll(m.Parts) != m.Tokens {
					t.Errorf("parts %+v of %d, want system %d and instructions %d", m.Parts, m.Tokens, c.system, c.instructions)
				}
				if want := slices.Concat([]string{"used"}, c.estimated, []string{"messages"}); !slices.Equal(m.Estimated, want) {
					t.Errorf("estimated %q, want %q", m.Estimated, want)
				}
			})
		}
	})

	t.Run("the summary is the difference it makes to the system message", func(t *testing.T) {
		const block = summaryHeading + "said"
		for _, c := range []struct {
			name    string
			fixed   string
			counted []string
			want    int
			exact   bool
		}{
			{"both counted", "SYS", []string{"SYS", "SYS" + block}, len(block), true},
			{"an empty fixed prompt", "", []string{block}, len(block), true},
			{"the whole message not counted", "SYS", []string{"SYS"}, EstimateTokens(block), false},
			{"the fixed prompt not counted", "SYS", []string{"SYS" + block}, EstimateTokens(block), false},
		} {
			t.Run(c.name, func(t *testing.T) {
				p := Assemble(Input{Fixed: c.fixed, Summary: &Summary{Text: "said"}, Messages: turn}, w)
				m := p.Measure(Counts{Texts: counted(c.counted...)})
				if m.Parts.Summary != c.want || slices.Contains(m.Estimated, "summary") == c.exact || addUpAll(m.Parts) != m.Tokens {
					t.Errorf("%+v, want a summary of %d, exact: %v", m, c.want, c.exact)
				}
			})
		}
	})

	t.Run("a part is the sum of its counted pieces", func(t *testing.T) {
		in := Input{Fixed: "SYS", Vision: true, Search: "Web results", Passages: passage("own"), Project: passage("law"),
			Messages: []Message{withImages(withFiles(msg(1, "user", query), a), "x.png", "y.png")}}
		p := Assemble(in, w)
		m := p.Measure(Counts{Texts: counted(p.Texts()...), Images: map[string]int{"x": 70, "y": 900}, Total: 5000})
		want := PromptParts{System: 3, MessageCount: 1, Files: len(FileBlock("a.txt", "alpha")), Images: 970, Search: len("Web results"),
			Passages: len(p.Blocks.Files) + len(p.Blocks.Project)}
		want.Messages = 5000 - addUpAll(want)
		if m.Parts != want || p.Blocks.Files == "" || p.Blocks.Project == "" {
			t.Fatalf("parts %+v, want %+v with the blocks %+v", m.Parts, want, p.Blocks)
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
		if want := (PromptParts{System: 100, Search: 250, Files: 150, MessageCount: 1}); m.Tokens != 500 || m.Parts != want {
			t.Fatalf("%d %+v, want 500 %+v", m.Tokens, m.Parts, want)
		}
		if want := []string{"files", "search"}; !slices.Equal(m.Estimated, want) {
			t.Fatalf("estimated %q, want %q", m.Estimated, want)
		}

		in.Fixed, in.Instructions, in.Summary = system+given, given, &Summary{Text: words(200)}
		p = Assemble(in, w)
		m = p.Measure(Counts{Total: 500})
		if addUpAll(m.Parts) != 500 || m.Tokens != 500 || m.Parts.Messages < 0 {
			t.Fatalf("%d %+v don't add up to 500", m.Tokens, m.Parts)
		}
		if i, s := m.Parts.Instructions, m.Parts.Summary; i == 0 || i >= EstimateTokens(given) || s == 0 || s >= 200 {
			t.Fatalf("instructions %d and summary %d, want both shrunk", i, s)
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
