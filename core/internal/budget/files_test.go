package budget

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/rag"
)

// file is a file of n tokens by the estimate, a little more with its name and fence.
func file(id string, n int) File {
	return File{ID: id, Name: id + ".txt", Text: words(n)}
}

// searchedIDs is the ids of the files of msgs that are searched, in order.
func searchedIDs(msgs []Message) string {
	var ids []string
	for _, m := range msgs {
		for _, f := range m.Files {
			if f.Searched {
				ids = append(ids, f.ID)
			}
		}
	}
	return strings.Join(ids, " ")
}

func TestMarkSearched(t *testing.T) {
	w := NewWindow(8192) // Room 6,144, so whole files may take 3,072
	retracted := withFiles(msg(3, "user", "gone"), file("new", 2000))
	retracted.Retracted = true
	gone := File{ID: "gone", Name: "gone.txt", Text: words(4000), Gone: true}
	stale := file("stale", 100)
	stale.Searched = true

	for _, c := range []struct {
		name string
		w    Window
		msgs []Message
		want string
	}{
		{"a file under half of the room is whole", w, []Message{withFiles(msg(1, "user", "q"), file("a", 2000))}, ""},
		{"a file over half of the room is searched", w, []Message{withFiles(msg(1, "user", "q"), file("a", 4000))}, "a"},
		{"a larger context has room for the same file", NewWindow(32768), []Message{withFiles(msg(1, "user", "q"), file("a", 4000))}, ""},
		{"the newer message's file is whole, the older one's searched", w, []Message{
			withFiles(msg(1, "user", "q"), file("old", 2000)), msg(2, "assistant", "a"), withFiles(msg(3, "user", "q"), file("new", 2000))}, "old"},
		{"in one message the cheapest file is taken first", w, []Message{
			withFiles(msg(1, "user", "q"), file("large", 2500), file("small", 1000))}, "large"},
		{"an older file that fits is whole after a newer one that doesn't", w, []Message{
			withFiles(msg(1, "user", "q"), file("old", 1000)), msg(2, "assistant", "a"), withFiles(msg(3, "user", "q"), file("new", 4000))}, "new"},
		{"a retracted message's file takes nothing", w, []Message{withFiles(msg(1, "user", "q"), file("old", 2000)), retracted}, ""},
		{"a file that is gone is never searched and takes nothing", w, []Message{
			withFiles(msg(1, "user", "q"), gone, file("a", 2000))}, ""},
		{"a mark already set is computed again", w, []Message{withFiles(msg(1, "user", "q"), stale)}, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := searchedIDs(MarkSearched(Input{Fixed: "S", Messages: c.msgs}, c.w)); got != c.want {
				t.Fatalf("searched %q, want %q", got, c.want)
			}
		})
	}

	t.Run("a long text leaves less for its file, and the prompt is not refused", func(t *testing.T) {
		in := Input{Fixed: "S", Messages: []Message{withFiles(msg(1, "user", words(5000)), file("a", 1500))}}
		if got := searchedIDs(MarkSearched(in, w)); got != "a" {
			t.Fatalf("searched %q", got)
		}
		if p := Assemble(in, w); p.Verdict != Send {
			t.Fatalf("verdict %d, err %v", p.Verdict, p.Err)
		}
	})

	t.Run("the input is not changed", func(t *testing.T) {
		build := func() []Message { return []Message{withFiles(msg(1, "user", "q"), file("a", 4000), stale)} }
		in := Input{Fixed: "S", Messages: build()}
		MarkSearched(in, w)
		if !reflect.DeepEqual(in.Messages, build()) {
			t.Fatal("in.Messages changed")
		}
	})
}

// para is a line of about 900 characters that starts with text: a passage of its own next to another one.
func para(text string) string { return text + strings.Repeat(" lorem ipsum", 75) }

func doc(id string, lines ...string) rag.Doc {
	return rag.Doc{ID: id, Name: id + ".txt", Text: strings.Join(lines, "\n")}
}

func TestFilePassages(t *testing.T) {
	const query = "boiler serial"
	a := doc("a", para("garden"), para("kitchen"), para("the boiler serial number"))
	block := func(pieces ...string) string { return passagesHeading + "\n\n" + strings.Join(pieces, "\n\n") }
	labelled := func(label, text string) string { return "[" + label + "]\n" + text }
	garden, kitchen := labelled("a.txt", para("garden")), labelled("a.txt", para("kitchen"))
	boiler := labelled("a.txt", para("the boiler serial number"))
	forTwo := EstimateTokens(block(garden, boiler, "(2 of 3 passages of a.txt)")) + 10

	// A whole passage of about 1,300 characters matches best; the short one after it matches too.
	long := "boiler serial boiler serial" + strings.Repeat(" lorem ipsum", 105)
	mixed := doc("m", long, para("the boiler serial number"))
	if best := rag.Rank([]rag.Doc{mixed}, query)[0]; best.Text != long {
		t.Fatalf("the best passage is %.40q", best.Text)
	}

	// Two sections with pages, and a file without either.
	paged := doc("p", "--- Page 1 ---", "# Heat", para("garden"), "--- Page 2 ---", "## Boiler", para("the boiler serial number"))
	section := "## Boiler\n" + para("the boiler serial number")

	for _, c := range []struct {
		name    string
		docs    []rag.Doc
		carried []string
		limit   int
		want    string
		ids     string // of the files that gave a passage
	}{
		{"a carried file gives all its passages, in reading order", []rag.Doc{a}, []string{"a"}, 5000,
			block(garden, kitchen, boiler, "(3 of 3 passages of a.txt)"), "a"},
		{"with room for two: the first and the matching one", []rag.Doc{a}, []string{"a"}, forTwo,
			block(garden, boiler, "(2 of 3 passages of a.txt)"), "a"},
		{"a file not carried gives only what matches", []rag.Doc{a}, nil, 5000, block(boiler, "(1 of 3 passages of a.txt)"), "a"},
		{"a file not carried without a match gives nothing", []rag.Doc{doc("x", para("garden"), para("kitchen"))}, nil, 5000, "", ""},
		{"a best passage too large is skipped for a smaller one", []rag.Doc{mixed}, nil, 320,
			block(labelled("m.txt", para("the boiler serial number")), "(1 of 2 passages of m.txt)"), "m"},
		{"two files, each with its passages and count, labelled with page and headings", []rag.Doc{paged, a}, nil, 5000,
			block(labelled("p.txt · page 2 · # Heat › ## Boiler", section), "(1 of 3 passages of p.txt)",
				boiler, "(1 of 3 passages of a.txt)"), "p a"},
		{"with room for one of two files, only the best one's", []rag.Doc{paged, a}, nil, 320,
			block(labelled("p.txt · page 2 · # Heat › ## Boiler", section), "(1 of 3 passages of p.txt)"), "p"},
	} {
		t.Run(c.name, func(t *testing.T) {
			got, ids := filePassages(passagesHeading, rag.Rank(c.docs, query), c.carried, c.limit)
			if got != c.want {
				t.Fatalf("got\n%.3000s\nwant\n%.3000s", got, c.want)
			}
			if got := strings.Join(ids, " "); got != c.ids {
				t.Fatalf("files %q, want %q", got, c.ids)
			}
		})
	}

	t.Run("the block is never over the limit", func(t *testing.T) {
		ranked := rag.Rank([]rag.Doc{paged, a, mixed, doc("d", para("boiler serial 0123456789"), para("7"))}, query)
		for limit := 0; limit <= 2000; limit += 50 {
			block, _ := filePassages(passagesHeading, ranked, []string{"d", "a"}, limit)
			if got := EstimateTokens(block); got > limit {
				t.Errorf("limit %d: block of %d", limit, got)
			}
		}
	})
}

func TestAssembleFilePassages(t *testing.T) {
	w := NewWindow(8192) // Trigger 4,916, Room 6,144
	const query = "boiler serial number"
	var lines []string
	for i := range 20 {
		lines = append(lines, para(fmt.Sprintf("paragraph %d", i+1)))
	}
	lines[16] = para("the boiler serial number is KX4471")
	manual := doc("manual", lines...)
	carried := File{ID: "manual", Name: "manual.txt", Text: manual.Text}
	passages := rag.Rank([]rag.Doc{manual}, query)
	fact := "boiler serial number " + strings.Repeat("w", 579)
	recalled := recallBlock([]string{"User: " + fact})
	without := func(in Input) Plan {
		in.Passages = nil
		return Assemble(in, w)
	}
	sum := func(p Plan) int { return p.Parts.System + p.Parts.Messages + p.Parts.Search + p.Parts.Files }

	full := Input{Fixed: "S", Summary: &Summary{Text: "x"}, Earlier: []Message{msg(1, "user", fact)}, Search: "Web results",
		Messages: []Message{withFiles(msg(2, "user", query), carried)}, Passages: passages}

	t.Run("the block goes after the text, before the recalled messages and the web results", func(t *testing.T) {
		p := Assemble(full, w)
		block, _ := filePassages(passagesHeading, passages, []string{"manual"}, w.Room/4)
		want := "user:" + strings.Join([]string{searchedLine("manual.txt"), query, block, recalled, "Web results"}, "\n\n")
		if got := sentTexts(p); got[len(got)-1] != want || !strings.Contains(block, "KX4471") {
			t.Fatalf("got %q, want %q", got[len(got)-1], want)
		}
	})

	t.Run("the block is counted under Files", func(t *testing.T) {
		p, base := Assemble(full, w), without(full)
		if p.Parts.Passages == 0 || p.Parts.Recall == 0 || sum(p) != p.Tokens {
			t.Fatalf("parts %+v, tokens %d", p.Parts, p.Tokens)
		}
		if p.Tokens-p.Parts.Recall != base.Tokens-base.Parts.Recall+p.Parts.Passages ||
			p.Parts.Files != base.Parts.Files+p.Parts.Passages ||
			p.Parts.Messages-p.Parts.Recall != base.Parts.Messages-base.Parts.Recall {
			t.Fatalf("with %d %+v, without %d %+v", p.Tokens, p.Parts, base.Tokens, base.Parts)
		}
	})

	t.Run("the plan names the files the prompt holds", func(t *testing.T) {
		unmatched := doc("unmatched", para("garden "+words(3500)), para("kitchen"))
		first := withFiles(msg(1, "user", "q"), File{ID: "unmatched", Name: "unmatched.txt", Text: unmatched.Text},
			File{ID: "gone", Name: "gone.txt", Text: "(gone)", Gone: true})
		last := withFiles(msg(3, "user", query), carried, file("whole", 100))
		last.Images = []Image{{ID: "image", Name: "image.png"}}
		p := Assemble(Input{Fixed: "S", Messages: []Message{first, msg(2, "assistant", "a"), last},
			Passages: rag.Rank([]rag.Doc{unmatched, manual}, query)}, w)
		if want := []string{"whole", "manual"}; p.Verdict != Send || !reflect.DeepEqual(p.Files, want) {
			t.Fatalf("verdict %d, files %q, want %q", p.Verdict, p.Files, want)
		}
	})

	t.Run("a prompt to compact names no files", func(t *testing.T) {
		p := Assemble(Input{Fixed: "S", Messages: append(chat(4, 700), withFiles(msg(9, "user", query), carried, file("whole", 100))),
			Passages: passages}, w)
		if p.Verdict != Compact || len(p.Files) != 0 {
			t.Fatalf("verdict %d, files %q", p.Verdict, p.Files)
		}
	})

	t.Run("over the trigger with the block is still sent", func(t *testing.T) {
		in := Input{Fixed: "S", Messages: []Message{msg(1, "user", words(1200)), msg(2, "assistant", words(1200)),
			msg(3, "user", words(1200)), msg(4, "assistant", words(1200)), withFiles(msg(5, "user", query), carried)}, Passages: passages}
		p, base := Assemble(in, w), without(in)
		if base.Tokens > w.Trigger || p.Tokens <= w.Trigger || p.Verdict != Send || p.Tokens > w.Room {
			t.Fatalf("without %d; with %d, verdict %d", base.Tokens, p.Tokens, p.Verdict)
		}
	})

	for name, c := range map[string]struct {
		verdict Verdict
		in      Input
	}{
		"a prompt to compact": {Compact, Input{Fixed: "S", Messages: append(chat(4, 700), withFiles(msg(9, "user", query), carried)), Passages: passages}},
		"a last assistant message": {Send, Input{Fixed: "S", Messages: []Message{withFiles(msg(1, "user", query), carried),
			msg(2, "assistant", query)}, Passages: passages}},
	} {
		t.Run(name+" has no block", func(t *testing.T) {
			p, base := Assemble(c.in, w), without(c.in)
			if p.Verdict != c.verdict || p.Parts.Passages != 0 || p.Tokens != base.Tokens {
				t.Fatalf("verdict %d, passages %d, tokens %d, without %d", p.Verdict, p.Parts.Passages, p.Tokens, base.Tokens)
			}
		})
	}
}

func TestAssembleProjectPassages(t *testing.T) {
	w := NewWindow(8192) // Trigger 4,916, Room 6,144
	const query = "boiler serial number"
	fact := para("the boiler serial number is KX4471")
	project := rag.RankRelated([]rag.Doc{doc("law", para("garden"), fact, para("kitchen")), doc("tax", para("roof"))}, query)
	block := func(pieces ...string) string { return projectHeading + "\n\n" + strings.Join(pieces, "\n\n") }
	matching := block("[law.txt]\n"+fact, "(1 of 3 passages of law.txt)")
	// facts is a file of n passages that all match query.
	facts := func(id string, n int) []rag.Passage {
		lines := make([]string, n)
		for i := range lines {
			lines[i] = fact
		}
		return rag.RankRelated([]rag.Doc{doc(id, lines...)}, query)
	}
	input := func(m Message) Input { return Input{Fixed: "S", Messages: []Message{m}, Project: project} }
	without := func(in Input, w Window) Plan {
		in.Project, in.ProjectNamed = nil, nil
		return Assemble(in, w)
	}
	last := func(p Plan) string {
		texts := sentTexts(p)
		return texts[len(texts)-1]
	}

	t.Run("the most it costs is a fifth of the room and 4,000 tokens", func(t *testing.T) {
		for context, limit := range map[int]int{4096: 614, 16384: 2457, 131072: 4000} {
			p := Assemble(Input{Fixed: "S", Messages: []Message{msg(1, "user", query)}, Project: facts("law", 100)}, NewWindow(context))
			// The next passage, of about 270 tokens, had no room.
			if p.Verdict != Send || p.Parts.Project > limit || p.Parts.Project < limit-300 {
				t.Errorf("context %d: verdict %d, a block of %d, want just under %d", context, p.Verdict, p.Parts.Project, limit)
			}
		}
	})

	t.Run("the chat's own files come first and leave it less room, or none", func(t *testing.T) {
		own := File{ID: "own", Name: "own.txt", Text: strings.Repeat(fact+"\n", 20)}
		for _, c := range []struct {
			name           string
			message        int // tokens of the last message
			least, atMost  int // of the project's block
			withoutOwnFile bool
		}{
			{"room for all of it", 1000, 900, w.Room / 5, false},
			{"less", 3900, 200, 900, false},
			{"none", 4500, 0, 0, false},
			{"the same message without the file's passages", 4500, 900, w.Room / 5, true},
		} {
			t.Run(c.name, func(t *testing.T) {
				in := Input{Fixed: "S", Messages: []Message{withFiles(msg(1, "user", query+" "+words(c.message)), own)},
					Passages: facts("own", 20), Project: facts("law", 20)}
				if c.withoutOwnFile {
					in.Passages = nil
				}
				p, base := Assemble(in, w), without(in, w)
				if p.Verdict != Send || p.Tokens > w.Room || p.Parts.Passages != base.Parts.Passages {
					t.Fatalf("verdict %d, tokens %d, parts %+v, without %+v", p.Verdict, p.Tokens, p.Parts, base.Parts)
				}
				if p.Parts.Project < c.least || p.Parts.Project > c.atMost {
					t.Fatalf("a block of %d, want %d to %d", p.Parts.Project, c.least, c.atMost)
				}
			})
		}
	})

	t.Run("it goes after the files' block, before the recalled messages and the web results", func(t *testing.T) {
		manual := doc("manual", para("garden"), fact)
		carried := file("manual", 4000)
		said := "boiler serial number " + strings.Repeat("w", 579)
		in := input(withFiles(msg(2, "user", query), carried))
		in.Passages = rag.Rank([]rag.Doc{manual}, query)
		in.Summary, in.Earlier, in.Search = &Summary{Text: "x"}, []Message{msg(1, "user", said)}, "Web results"
		p := Assemble(in, w)
		files, _ := filePassages(passagesHeading, in.Passages, []string{"manual"}, w.Room/4)
		want := "user:" + strings.Join([]string{searchedLine("manual.txt"), query, files, matching,
			recallBlock([]string{"User: " + said}), "Web results"}, "\n\n")
		if got := last(p); got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
		if want := []string{"manual", "law"}; !reflect.DeepEqual(p.Files, want) {
			t.Fatalf("files %q, want %q", p.Files, want)
		}

		base := without(in, w)
		if p.Parts.Project != EstimateTokens(matching) || p.Tokens != base.Tokens+p.Parts.Project ||
			p.Parts.Files != base.Parts.Files+p.Parts.Project || p.Parts.Messages != base.Parts.Messages ||
			p.Parts.System+p.Parts.Messages+p.Parts.Search+p.Parts.Files != p.Tokens {
			t.Fatalf("with %d %+v, without %d %+v", p.Tokens, p.Parts, base.Tokens, base.Parts)
		}
	})

	t.Run("alone it goes after the message", func(t *testing.T) {
		if got, want := last(Assemble(input(msg(1, "user", query)), w)), "user:"+query+"\n\n"+matching; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	})

	t.Run("a named file is given from its start, matching or not", func(t *testing.T) {
		lines := make([]string, 20)
		for i := range lines {
			lines[i] = para(fmt.Sprintf("paragraph %c", 'a'+i))
		}
		lines[10] = para("paragraph about kitchens")
		ranked := rag.RankRelated([]rag.Doc{doc("tax", fact), doc("contract", lines...)}, "which paragraph mentions kitchens")
		in := Input{Fixed: "S", Messages: []Message{msg(1, "user", "which paragraph of contract.txt mentions kitchens?")}, Project: ranked,
			ProjectNamed: []string{"contract"}}
		p := Assemble(in, w) // room for four passages; the one that matches is one of them
		want := block("[contract.txt]\n"+lines[0], "[contract.txt]\n"+lines[1], "[contract.txt]\n"+lines[2], "[contract.txt]\n"+lines[10],
			"(4 of 20 passages of contract.txt)")
		if got := last(p); got != "user:which paragraph of contract.txt mentions kitchens?\n\n"+want {
			t.Fatalf("got %q, want %q", got, want)
		}
		if want := []string{"contract"}; !reflect.DeepEqual(p.Files, want) {
			t.Fatalf("files %q, want %q", p.Files, want)
		}
	})

	t.Run("without a match, or without room, there is no block", func(t *testing.T) {
		nothing := input(msg(1, "user", "plan a trip"))
		nothing.Project = rag.RankRelated([]rag.Doc{doc("law", para("garden"), fact)}, "plan a trip")
		for name, in := range map[string]Input{
			"no match":                 nothing,
			"no room":                  input(msg(1, "user", query+" "+words(6040))),
			"a last assistant message": {Fixed: "S", Messages: []Message{msg(1, "user", query), msg(2, "assistant", query)}, Project: project},
			"a prompt to compact":      {Fixed: "S", Messages: append(chat(4, 700), msg(9, "user", query)), Project: project},
			"a refused prompt":         input(msg(1, "user", words(7000))),
		} {
			if got, want := Assemble(in, w), without(in, w); !reflect.DeepEqual(got, want) {
				t.Errorf("%s: got %+v, want %+v", name, got, want)
			}
		}
	})

	t.Run("over the trigger with the block is still sent", func(t *testing.T) {
		in := input(msg(5, "user", query))
		in.Messages = append(chat(2, 1200), in.Messages...)
		p, base := Assemble(in, w), without(in, w)
		if base.Tokens > w.Trigger || p.Tokens <= w.Trigger || p.Verdict != Send {
			t.Fatalf("without %d; with %d, verdict %d", base.Tokens, p.Tokens, p.Verdict)
		}
	})
}
