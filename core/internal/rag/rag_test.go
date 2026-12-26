package rag_test

import (
	"slices"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/rag"
)

// para is a line of about 900 characters that starts with text: a passage of its own next to another one.
func para(text string) string { return text + strings.Repeat(" lorem ipsum", 75) }

func doc(id string, lines ...string) rag.Doc {
	return rag.Doc{ID: id, Name: id + ".txt", Text: strings.Join(lines, "\n")}
}

// places is each passage as "<doc id><ord>", with "*" when it matches.
func places(ps []rag.Passage) string {
	out := make([]string, len(ps))
	for i, p := range ps {
		out[i] = p.DocID + string(rune('0'+p.Ord))
		if p.Match {
			out[i] += "*"
		}
	}
	return strings.Join(out, " ")
}

func TestRank(t *testing.T) {
	a := doc("a", para("garden"), para("the boiler is old"), para("kitchen"))
	b := doc("b", para("roof"), para("the boiler has a serial number"))
	section := doc("s", "# Boiler", para("first"), para("second"))

	for _, c := range []struct {
		name  string
		docs  []rag.Doc
		query string
		want  string
	}{
		{"both words come first and match, one of two does not", []rag.Doc{a, b}, "boiler serial", "b1* a1 a0 a2 b0"},
		{"a one-word query matches a passage with the word", []rag.Doc{a, b}, "kitchen?", "a2* a0 a1 b0 b1"},
		{"a word only in the heading trail matches", []rag.Doc{section}, "boiler", "s0* s1*"},
		{"stop words only: file order, no match", []rag.Doc{a, b}, "what is the", "a0 a1 a2 b0 b1"},
		{"an empty query: file order, no match", []rag.Doc{a, b}, "", "a0 a1 a2 b0 b1"},
		{"equal scores keep file order", []rag.Doc{b, a}, "lorem", "b0* a0* a2* a1* b1*"},
		{"no docs", nil, "boiler", ""},
		{"a doc with blank text", []rag.Doc{doc("x", " ", "\t")}, "boiler", ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := places(rag.Rank(c.docs, c.query)); got != c.want {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}

	t.Run("a passage says where it comes from", func(t *testing.T) {
		got := rag.Rank([]rag.Doc{a, section}, "boiler second")[0]
		want := rag.Passage{Doc: 1, DocID: "s", Name: "s.txt", Heading: "# Boiler", Ord: 1, Text: para("second"), Match: true}
		want.From = strings.Index(section.Text, "second")
		want.To = len(section.Text)
		if got != want {
			t.Fatalf("got %+v, want %+v", got, want)
		}
	})
	t.Run("a passage has its place in the file", func(t *testing.T) {
		d := doc("d", "", para("  first ș"), "", para("second"), "")
		for _, p := range rag.Rank([]rag.Doc{d}, "second") {
			if d.Text[p.From:p.To] != p.Text {
				t.Errorf("passage %d: [%d:%d] is not its text", p.Ord, p.From, p.To)
			}
		}
	})
}

func TestRankRelated(t *testing.T) {
	a := doc("a", para("garden"), para("the boiler is old"), para("a boiler serial number"), para("the warranty card"))
	b := doc("b", para("roof"), para("the boiler number KX4471 has a warranty of five years"))

	for _, c := range []struct {
		name, query, want string
	}{
		// The words that no passage has weigh the most.
		{"two words of a long question don't match, the ones that carry it do",
			"which boiler warranty lasts five years after installing serial number KX4471", "b1* a2 a3 a1 a0 b0"},
		{"the same two words are enough for a short question", "boiler number?", "a2* b1* a1 a0 a3 b0"},
		{"one word never matches", "KX4471", "b1 a0 a1 a2 a3 b0"},
		{"one word repeated is still one", "roof roof roof", "b0 a0 a1 a2 a3 b1"},
		{"nothing is close: no passage matches", "plan trip lisbon", "a0 a1 a2 a3 b0 b1"},
		{"an empty query: file order, no match", "", "a0 a1 a2 a3 b0 b1"},
	} {
		t.Run(c.name, func(t *testing.T) {
			docs := []rag.Doc{a, b}
			got := places(rag.RankRelated(docs, c.query))
			if got != c.want {
				t.Errorf("got %q, want %q", got, c.want)
			}
			unmarked := func(s string) string { return strings.ReplaceAll(s, "*", "") }
			if rank := places(rag.Rank(docs, c.query)); unmarked(rank) != unmarked(got) {
				t.Errorf("order %q, want Rank's %q", got, rank)
			}
		})
	}
}

func TestRankPages(t *testing.T) {
	docs := []rag.Doc{
		doc("a", para("before"), "--- Page 3 ---", para("starts with it"), para("after it"),
			para("holds the next --- Page 9 --- inside a line"), "--- Page 4 ---", para("last")),
		doc("b", para("no pages")),
	}
	var pages []int
	for _, p := range rag.Rank(docs, "") {
		pages = append(pages, p.Page)
	}
	if want := []int{0, 3, 3, 3, 4, 0}; !slices.Equal(pages, want) {
		t.Fatalf("pages %v, want %v", pages, want)
	}
}
