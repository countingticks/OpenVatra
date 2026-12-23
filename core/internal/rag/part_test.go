package rag_test

import (
	"slices"
	"testing"

	"github.com/countingticks/openvatra/core/internal/rag"
)

func TestLinksParts(t *testing.T) {
	const (
		block     = "what is the engine block made out of?"
		crankcase = "The crankcase of the S58 engine is made of gravity die-cast Al Si 7 Cu 0.5 Mg."
		tower     = "The harbour tower opened in 1889 and has 3 floors.\nIts stone walls are painted white."
		shed      = "The garden shed needs fresh paint every summer."
	)
	for _, c := range []struct {
		name, question, file, answer string
		want                         []string
	}{
		{
			"the fact at the end of a long sentence", block, crankcase,
			"Based on the provided technical training document for the S58 engine, the engine block (referred to as the crankcase in the text) is made of gravity die-cast aluminum alloy.",
			[]string{"gravity die-cast aluminum alloy"},
		},
		{
			"a list item with a label", block, crankcase,
			"* Crankcase (Engine Block): Made of gravity die-cast Al Si 7 Cu 0.5 Mg.",
			[]string{"gravity die-cast Al Si 7 Cu 0.5 Mg"},
		},
		{
			"words in another order", block, "4.1.1. Oil sump\nThe sump of the S58 engine is a cast aluminium design made of AlSi9Cu3.",
			"* Oil Sump: Made of cast aluminium AlSi9Cu3.",
			[]string{"cast aluminium AlSi9Cu3"},
		},
		{
			"a year alone", "When did the harbour tower open?", tower,
			"The harbour tower opened in 1889.", []string{"opened in 1889"},
		},
		{
			"two facts in two clauses", "What about the harbour tower?", tower,
			"The harbour tower opened in 1889, and it has 3 floors.", []string{"opened in 1889", "3 floors"},
		},
		{
			"a fact over two lines of the file", "What do we do with the shed?", "Before the winter the shed gets two coats\nof linseed oil and new hinges.",
			"The shed gets two coats of linseed oil.", []string{"gets two coats of linseed oil"},
		},
		{
			"a comma and a colon in a number", "How is the paste mixed?", "Mix the paste with 0,5 litres of water at 12:30 sharp.",
			"The paste is mixed with 0,5 litres water at 12:30 sharp.", []string{"0,5 litres water at 12:30 sharp"},
		},
		{
			"two words after it", "What does the shed need?", shed,
			"The shed needs fresh paint every summer, or fresh paint gladly somehow.",
			[]string{"needs fresh paint every summer", "fresh paint gladly somehow"},
		},
		{
			"three words after it", "What does the shed need?", shed,
			"The garden shed needs fresh paint gladly somehow today.", []string{"garden shed needs fresh paint"},
		},
		{"no question", "", shed, "The garden shed needs fresh paint.", []string{"garden shed needs fresh paint"}},
		{
			"diacritics and an emoji before it", "Ce acoperiș are șura?", "Șura veche are acoperiș din țiglă roșie arsă.",
			"Da 😀 șura are un acoperiș din țiglă roșie arsă.", []string{"țiglă roșie arsă"},
		},
		{
			"bold, a link and code", block, crankcase,
			"The [engine block](https://example.com/gravity_die-cast) is **made of _gravity_ [die-cast](https://example.com/x) `Al Si 7`** Cu.",
			[]string{"gravity_ [die-cast](https://example.com/x) `Al Si 7`** Cu"},
		},
		{
			"one new word that is no number", "What does the garden shed need, fresh paint?", shed,
			"The garden shed needs fresh paint.", []string{"The garden shed needs fresh paint."},
		},
		{
			"only the question again", "The garden shed needs fresh paint?", shed,
			"The garden shed needs fresh paint.", []string{"The garden shed needs fresh paint."},
		},
		{
			"two without a part in a row", "The garden shed needs fresh paint?", shed,
			"The garden shed needs fresh paint. Fresh paint the garden shed needs.",
			[]string{"The garden shed needs fresh paint. Fresh paint the garden shed needs."},
		},
		{
			"one with a part beside one without", "The garden shed needs fresh paint?", shed,
			"The garden shed needs fresh paint. The garden shed needs paint every summer.",
			[]string{"The garden shed needs fresh paint.", "every summer"},
		},
	} {
		t.Run(c.name, func(t *testing.T) {
			docs := []rag.Doc{doc("a", c.file)}
			links := rag.Links(c.question, c.answer, rag.LinkSentences(c.answer), docs, bestOf(t, c.answer, docs))
			if got := linked(c.answer, links); !slices.Equal(got, c.want) {
				t.Fatalf("got %q, want %q", got, c.want)
			}
		})
	}
}

// bestOf is each sentence's best passage by any share of its words: a part doesn't depend on the limits.
func bestOf(t *testing.T, answer string, docs []rag.Doc) []*rag.Passage {
	t.Helper()
	var out []*rag.Passage
	for i, cs := range rag.Candidates(rag.LinkSentences(answer), docs, rag.LinkVectors{}) {
		p, ok := rag.Best(cs, rag.Limits{})
		if !ok {
			t.Fatalf("sentence %d has no passage", i)
		}
		out = append(out, &p)
	}
	return out
}

func TestLinksPartsShareTheirPassage(t *testing.T) {
	const file = "--- Page 3 ---\nNothing here.\n--- Page 4 ---\nThe harbour tower opened in 1889 and has 3 floors."
	const answer = "The harbour tower opened in 1889, and it has 3 floors."
	got := link("", answer, []rag.Doc{doc("a", file)}, rag.LinkVectors{})
	if len(got) != 2 {
		t.Fatalf("got %+v, want 2 links", got)
	}
	got[0].From, got[0].To = got[1].From, got[1].To
	if got[0] != got[1] || got[0].Page != 4 || got[0].Text != "The harbour tower opened in 1889 and has 3 floors." {
		t.Fatalf("got %+v", got)
	}
}
