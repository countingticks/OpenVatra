package rag_test

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/sentences"
)

// limits are the tests' own: the measured ones may change.
var limits = rag.Limits{Words: 0.5, Meaning: 0.75, Keywords: 0.75}

// link is what the app does with an answer: its sentences, each one's best passage, the stretches.
func link(question, answer string, docs []rag.Doc, v rag.LinkVectors) []rag.Link {
	ss := rag.LinkSentences(answer)
	best := make([]*rag.Passage, len(ss))
	for i, cs := range rag.Candidates(ss, docs, v) {
		if p, ok := rag.Best(cs, limits); ok {
			best[i] = &p
		}
	}
	return rag.Links(question, answer, ss, docs, best)
}

// stretch cuts s by UTF-16 places.
func stretch(s string, from, to int) string {
	return string(utf16.Decode(utf16.Encode([]rune(s))[from:to]))
}

// linked is the stretches of answer that got a link.
func linked(answer string, links []rag.Link) []string {
	var out []string
	for _, l := range links {
		out = append(out, stretch(answer, l.From, l.To))
	}
	return out
}

func TestLinkSentences(t *testing.T) {
	for _, c := range []struct {
		name, answer string
		want         []string
	}{
		{"3 and 4 different terms", "Old boiler leaks. The boiler, the old boiler leaks. The old boiler leaks water.", []string{"The old boiler leaks water."}},
		{"a colon at the end", "The old boiler leaks water:\n\n**The old boiler leaks water:**", nil},
		{"a colon in the middle", "The old boiler: it leaks water.", []string{"The old boiler: it leaks water."}},
	} {
		t.Run(c.name, func(t *testing.T) {
			var got []string
			for _, s := range rag.LinkSentences(c.answer) {
				got = append(got, s.Text)
			}
			if !slices.Equal(got, c.want) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

func TestCandidatesNumbers(t *testing.T) {
	const page = "\n--- Page 1886 ---\n"
	for _, c := range []struct {
		name, sentence, file string
		want                 bool
	}{
		{"the same number", "The tower opened in 1889.", "The tower opened in 1889.", true},
		{"another number", "The tower opened in 1886.", "The tower opened in 1889.", false},
		{"a comma and a space between thousands", "It has 1,889 steps.", "It has 1 889 steps.", true},
		{"a dot, a no-break space, an apostrophe", "It has 1.234.567 steps.", "It has 1\u00a0234\u202f567 or 1'234'567 steps.", true},
		{"a decimal without its sign", "It weighs 3.5 tons.", "It weighs 35 tons.", true},
		{"another decimal", "It weighs 3.5 tons.", "It weighs 3.6 tons.", false},
		{"digits glued to letters", "The part is 4471.", "The part is KX4471.", true},
		{"a leading zero counts", "The code is 007.", "The code is 7.", false},
		{"a part of a number with a space", "There were 12 groups.", "in 12 300 people", true},
		{"the whole of a number with a space", "There were 12300 people.", "in 12 300 people", true},
		{"no group of thousands", "There were 1230 people.", "in 12 30 people", false},
		{"one of two numbers is missing", "It opened in 1889 with 3 floors.", "It opened in 1889.", false},
		{"only in a page line", "The tower opened in 1886.", "The tower opened." + page + "It opened then.", false},
		{"only in the heading", "The tower opened in 1889.", "# Tower 1889\nIt opened then.", true},
	} {
		t.Run(c.name, func(t *testing.T) {
			ss := []sentences.Sentence{{To: len(c.sentence), Text: c.sentence}}
			got := rag.Candidates(ss, []rag.Doc{doc("a", c.file)}, rag.LinkVectors{})
			if len(got) != 1 || (len(got[0]) == 1) != c.want {
				t.Fatalf("got %+v, want a candidate: %v", got, c.want)
			}
		})
	}
}

func TestCandidatesScores(t *testing.T) {
	ss := rag.LinkSentences("The old boiler leaks water.")
	docs := []rag.Doc{
		doc("a", "# Boiler", para("old"), para("nothing")),
		doc("b", para("water leaks from the boiler, the old one")),
	}
	v := rag.LinkVectors{
		Sentences: [][]float32{{0.6, 0.8}},
		Passages:  []map[int][]float32{{0: {1, 0}, 1: {1, 0, 0}}}, // the second one's length differs; doc b has none
	}
	got := rag.Candidates(ss, docs, v)[0]
	type score struct {
		place         string
		share, cosine float64
		vector        bool
	}
	var scores []score
	for _, c := range got {
		scores = append(scores, score{places([]rag.Passage{c.Passage}), c.Share, float64(float32(c.Cosine)), c.Vector})
	}
	want := []score{{"a0", 0.5, float64(float32(0.6)), true}, {"a1", 0.25, 0, false}, {"b0", 1, 0, false}}
	if !slices.Equal(scores, want) {
		t.Fatalf("got %+v, want %+v", scores, want)
	}
}

func TestBest(t *testing.T) {
	meaning := func(ord int, cosine, share float64) rag.Candidate {
		return rag.Candidate{Passage: rag.Passage{Ord: ord}, Cosine: cosine, Share: share, Vector: true}
	}
	words := func(ord int, share float64) rag.Candidate {
		return rag.Candidate{Passage: rag.Passage{Ord: ord}, Share: share}
	}
	for _, c := range []struct {
		name string
		cs   []rag.Candidate
		want int // Ord, -1 = none
	}{
		{"no candidates", nil, -1},
		{"meaning exactly at its limit", []rag.Candidate{meaning(0, 0.9, 0.6)}, 0},
		{"meaning just under", []rag.Candidate{meaning(0, 0.9, 0.599)}, -1},
		{"keywords exactly at their limit", []rag.Candidate{words(0, 0.75)}, 0},
		{"keywords just under", []rag.Candidate{words(0, 0.749)}, -1},
		{"the passage without a vector is further over its limit", []rag.Candidate{meaning(0, 0.8, 0.8), words(1, 0.9)}, 1},
		{"the passage with a vector is", []rag.Candidate{words(0, 0.8), meaning(1, 0.9, 0.8)}, 1},
		{"a tie goes to the earlier one", []rag.Candidate{words(0, 0.5), meaning(1, 0.8, 0.8), words(2, 0.8)}, 1},
	} {
		t.Run(c.name, func(t *testing.T) {
			p, ok := rag.Best(c.cs, limits)
			if ok != (c.want >= 0) || ok && p.Ord != c.want {
				t.Fatalf("got %d %v, want %d", p.Ord, ok, c.want)
			}
		})
	}
}

func TestLinksJoin(t *testing.T) {
	docs := []rag.Doc{doc("a", "The old boiler leaks water at night.", "The new pump hums loudly all day.")}
	const boiler, pump = "The old boiler leaks water.", "The new pump hums loudly."
	const question = boiler + pump // so no sentence says more than the question, and each is linked whole
	for _, c := range []struct {
		name, answer string
		want         []string
	}{
		{"two of a paragraph", boiler + "\n" + pump, []string{boiler + "\n" + pump}},
		{"in two list items", "- " + boiler + "\n- " + pump, []string{boiler, pump}},
		{"an unlinked one between", boiler + " Cats chase small grey mice. " + pump, []string{boiler, pump}},
		{"a short one between", boiler + " It leaks water. " + pump, []string{boiler, pump}},
		{"one that ends in a colon between", boiler + "\n\n**The old boiler leaks water:**\n\n" + boiler, []string{boiler, boiler}},
		{"none", "Cats chase small grey mice.", nil},
		{"no prose", "# " + boiler, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			if got := linked(c.answer, link(question, c.answer, docs, rag.LinkVectors{})); !slices.Equal(got, c.want) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
	t.Run("one that ends in a colon between, in one paragraph", func(t *testing.T) {
		// Cut makes no such sentence today: a colon ends one only at the end of its block.
		answer := boiler + " **The old boiler leaks water:** " + pump
		at := strings.Index(answer, pump)
		ss := []sentences.Sentence{{To: len(boiler), Text: boiler}, {From: at, To: len(answer), Text: pump}}
		p := rag.Rank(docs, "boiler")[0]
		if got := linked(answer, rag.Links(question, answer, ss, docs, []*rag.Passage{&p, &p})); !slices.Equal(got, []string{boiler, pump}) {
			t.Fatalf("got %q", got)
		}
	})
	t.Run("no docs", func(t *testing.T) {
		if got := link(question, boiler, nil, rag.LinkVectors{}); len(got) != 0 {
			t.Fatalf("got %+v", got)
		}
	})
}

func TestLinksPlaces(t *testing.T) {
	const line = "Centrala veche 😀 curge în șopron."
	docs := []rag.Doc{doc("x", para("other")), doc("a", para("😀 șură"), line+strings.Repeat(" umple", 180), para("last"))}
	answer := "Da, așa 😀 e. " + line + " Atât."
	got := link("", answer, docs, rag.LinkVectors{})
	if len(got) != 1 || got[0].DocID != "a" || got[0].Page != 0 {
		t.Fatalf("got %+v", got)
	}
	if s := stretch(answer, got[0].From, got[0].To); s != strings.TrimSuffix(line, ".") {
		t.Errorf("in the answer: %q", s)
	}
	if s, want := stretch(docs[1].Text, got[0].At, got[0].At+got[0].Len), strings.Split(docs[1].Text, "\n")[1]; s != want {
		t.Errorf("in the file: %q", s)
	}
}

func TestLinksText(t *testing.T) {
	const wanted = "The old boiler leaks water."
	filler := strings.Repeat("Nothing to see here. ", 20) // 420 characters
	for _, c := range []struct {
		name string
		file string
		page int
		text string
	}{
		{
			"a passage over two pages",
			"--- Page 3 ---\nThe pump is new.\n--- Page 4 ---\nThe old boiler leaks water, they say.\nCall us.\n--- Page 5 ---\nBye.",
			4, "The old boiler leaks water, they say.\nCall us.\nBye.",
		},
		{"the first of equal lines", "One.\nThe old boiler leaks water.\nOld boiler leaks water.", 0, "The old boiler leaks water.\nOld boiler leaks water."},
		{"a line of 900 characters", filler + wanted + " " + strings.TrimSpace(filler+filler), 0, wanted + " " + strings.TrimSpace(filler+filler)},
	} {
		t.Run(c.name, func(t *testing.T) {
			got := link("", wanted, []rag.Doc{doc("a", c.file)}, rag.LinkVectors{})
			if len(got) != 1 || got[0].Page != c.page || got[0].Text != c.text {
				t.Fatalf("got %+v", got)
			}
		})
	}
	t.Run("a passage of over 1,500 characters", func(t *testing.T) {
		file := "Short.\n" + wanted + strings.Repeat(" ș😀", 100) + "\n" + strings.Repeat("ș", 1390)
		got := link("", wanted, []rag.Doc{doc("a", file)}, rag.LinkVectors{})
		if len(got) != 1 || got[0].Text != string([]rune(strings.TrimPrefix(file, "Short.\n"))[:1500]) {
			t.Fatalf("got %+v", got)
		}
	})
}
