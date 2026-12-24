// Package rag finds the passages of attached files that match a question.
package rag

import (
	"cmp"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/countingticks/openvatra/core/internal/passages"
)

// Doc is a text to look through; most are files' extracted text.
type Doc struct {
	ID, Name, Text string
	Unstored       bool // not an attached file: Link computes its vectors for the one call. Only Link takes such a Doc.
}

// Passage is a stretch of a Doc.
type Passage struct {
	Doc         int // the Doc's position in the list ranked
	DocID, Name string
	Heading     string // passages.Passage.Heading
	Page        int    // from the "--- Page N ---" lines; 0 = none
	Ord         int    // position in the Doc, from 0
	Text        string
	From, To    int  // passages.Passage.From and To
	Match       bool // it answers the query well enough for a message that doesn't carry the file
}

// pageLine is the line the PDF text extraction writes before each page.
var pageLine = regexp.MustCompile(`^--- Page (\d+) ---$`)

// Rank is every passage of docs, best first. Without a usable query they are in file order and none matches.
func Rank(docs []Doc, query string) []Passage {
	all, scores := byKeywords(docs, passages.Terms(query))
	return bestFirst(all, scores)
}

// byKeywords is every passage of docs in file order, those that hold enough of terms marked, and their BM25 scores.
func byKeywords(docs []Doc, terms []string) ([]Passage, []float64) {
	var all []Passage
	for i, d := range docs {
		all = append(all, split(i, d)...)
	}
	if len(terms) == 0 {
		return all, make([]float64, len(all))
	}
	wanted := map[string]bool{}
	for _, t := range terms {
		wanted[t] = true
	}

	scored := make([][]string, len(all))
	for i, p := range all {
		scored[i] = passages.Terms(p.scored())
		held := map[string]bool{}
		for _, t := range scored[i] {
			if wanted[t] {
				held[t] = true
			}
		}
		all[i].Match = len(held) >= min(2, len(wanted))
	}
	return all, passages.NewBM25(scored).Score(terms)
}

// bestFirst is all ordered by scores, highest first; equal scores keep their order.
func bestFirst(all []Passage, scores []float64) []Passage {
	order := make([]int, len(all))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(scores[b], scores[a]) })
	ranked := make([]Passage, len(all))
	for i, at := range order {
		ranked[i] = all[at]
	}
	return ranked
}

// scored is the text a passage is found by: its heading trail, then its own text.
func (p Passage) scored() string { return p.Heading + "\n" + p.Text }

// split is the passages of d, the doc at position doc, in reading order.
func split(doc int, d Doc) []Passage {
	var out []Passage
	page := 0 // of the last marker line read
	for _, p := range passages.Split(d.Text) {
		lines := strings.Split(p.Text, "\n")
		if n, ok := pageOf(lines[0]); ok {
			page = n
		}
		out = append(out, Passage{Doc: doc, DocID: d.ID, Name: d.Name, Heading: p.Heading, Page: page, Ord: p.Index,
			Text: p.Text, From: p.From, To: p.To})
		for _, l := range lines[1:] {
			if n, ok := pageOf(l); ok {
				page = n
			}
		}
	}
	return out
}

func pageOf(line string) (int, bool) {
	m := pageLine.FindStringSubmatch(line)
	if m == nil {
		return 0, false
	}
	n, err := strconv.Atoi(m[1])
	return n, err == nil
}
