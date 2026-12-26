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

// The limits for files that go with every message (decision 306): "Plan a trip" has to match nothing in them.
const (
	// relatedCosine is how close to the query a passage has to be to match without its words.
	relatedCosine = 0.45
	// relatedWordsCosine is how close one that holds the query's words has to be.
	relatedWordsCosine = 0.35
	// relatedShare is the part of the weights of the query's terms that a passage without a vector has to hold.
	relatedShare = 0.4
)

// hit is what a passage holds of a query's terms.
type hit struct {
	held, terms int     // different terms: in the passage, and in the query
	share       float64 // the weights of those held, as a part of all the query's
}

// holdsWords reports whether the passage has two of the terms, or the only one.
func (h hit) holdsWords() bool { return h.held >= min(2, h.terms) }

// rule says which passages match.
type rule struct {
	words   func(h hit) bool                 // without a vector of the passage or of the query
	vector  func(h hit, cosine float32) bool // with both
	closest bool                             // when no passage matches, the closest ones do if they are close enough
}

var (
	// attachedRule is for files the user attached: they are what the message is about, so nearly always some match.
	attachedRule = rule{
		words:   hit.holdsWords,
		vector:  func(h hit, cosine float32) bool { return h.holdsWords() || cosine >= minCosine },
		closest: true,
	}
	relatedRule = rule{
		words: func(h hit) bool { return h.held >= 2 && h.share >= relatedShare },
		vector: func(h hit, cosine float32) bool {
			return cosine >= relatedCosine || h.holdsWords() && cosine >= relatedWordsCosine
		},
	}
)

// pageLine is the line the PDF text extraction writes before each page.
var pageLine = regexp.MustCompile(`^--- Page (\d+) ---$`)

// Rank is every passage of docs, best first. Without a usable query they are in file order and none matches.
func Rank(docs []Doc, query string) []Passage { return rankByWords(docs, query, attachedRule) }

// RankRelated is Rank for files the message doesn't carry: fewer passages match, and none when nothing is close.
func RankRelated(docs []Doc, query string) []Passage { return rankByWords(docs, query, relatedRule) }

func rankByWords(docs []Doc, query string, r rule) []Passage {
	terms := passages.Terms(query)
	all, hits, scores := byKeywords(docs, terms)
	if len(terms) > 0 {
		for i := range all {
			all[i].Match = r.words(hits[i])
		}
	}
	return bestFirst(all, scores)
}

// byKeywords is every passage of docs in file order, what each holds of terms, and their BM25 scores.
func byKeywords(docs []Doc, terms []string) ([]Passage, []hit, []float64) {
	var all []Passage
	for i, d := range docs {
		all = append(all, split(i, d)...)
	}
	hits := make([]hit, len(all))
	if len(terms) == 0 {
		return all, hits, make([]float64, len(all))
	}
	scored := make([][]string, len(all))
	for i, p := range all {
		scored[i] = passages.Terms(p.scored())
	}
	index := passages.NewBM25(scored)

	weights, total := map[string]float64{}, 0.0
	for _, t := range terms {
		if _, ok := weights[t]; !ok {
			weights[t] = index.Weight(t)
			total += weights[t]
		}
	}
	for i, words := range scored {
		held, sum := map[string]bool{}, 0.0
		for _, t := range words {
			if weight, ok := weights[t]; ok && !held[t] {
				held[t] = true
				sum += weight
			}
		}
		hits[i] = hit{held: len(held), terms: len(weights), share: sum / total}
	}
	return all, hits, index.Score(terms)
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
