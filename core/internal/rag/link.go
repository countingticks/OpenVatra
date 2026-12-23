package rag

import (
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/passages"
	"github.com/countingticks/openvatra/core/internal/sentences"
)

const (
	// minLinkTerms is how many different terms a sentence needs to be linked: fewer say too little to compare.
	minLinkTerms = 4
	// longLine is the length in runes over which a line is looked through by its sentences: extracted PDF text can
	// have a whole paragraph on one line.
	longLine = 200
	// maxLinkText is how many runes of a passage a Link carries.
	maxLinkText = 1500
	// scoreSlack makes up for rounding, so a score that is the limit on paper reaches it.
	scoreSlack = 1e-9
)

// Limits is what a passage has to reach to be linked with a sentence. Set by `npm run eval:links`.
type Limits struct {
	Words    float64 // the words' part of a score by meaning, 0 to 1; the cosine has the rest
	Meaning  float64 // the least score with vectors
	Keywords float64 // the least share of words without
}

// LinkLimits are the measured ones.
var LinkLimits = Limits{Words: 0.55, Meaning: 0.51, Keywords: 0.5}

// LinkVectors are the vectors at hand, of length 1; nil or empty = none for that sentence or passage.
type LinkVectors struct {
	Sentences [][]float32         // by position in the sentences
	Passages  []map[int][]float32 // by Doc, then Ord
}

// Candidate is a passage that a sentence may be linked with.
type Candidate struct {
	Passage Passage
	Share   float64 // of the sentence's different terms, how many the passage holds, 0 to 1
	Cosine  float64 // when Vector
	Vector  bool    // both have a vector of the same length
}

// Link is a stretch of an answer and the passage it is close to. All places count UTF-16 units.
type Link struct {
	From, To int // in the answer
	DocID    string
	Page     int    // where Text starts; 0 = the file has no pages
	At, Len  int    // the passage in Doc.Text
	Text     string // the passage from the line closest to the stretch on, at most 1,500 characters
}

// LinkSentences is the sentences of answer that can be linked: those with at least 4 different terms that don't end in a
// colon. A line that introduces a list says nothing a passage can back, yet it scores as high as a real match.
func LinkSentences(answer string) []sentences.Sentence {
	var out []sentences.Sentence
	for _, s := range sentences.Cut(answer) {
		if len(termSet(s.Text)) >= minLinkTerms && !strings.HasSuffix(s.Text, ":") {
			out = append(out, s)
		}
	}
	return out
}

// Candidates is, for each sentence, the passages of docs that hold all of its numbers, in file order.
func Candidates(ss []sentences.Sentence, docs []Doc, v LinkVectors) [][]Candidate {
	type source struct {
		passage Passage
		terms   map[string]bool
		numbers map[string]bool
		vector  []float32
	}
	var sources []source
	for i, d := range docs {
		for _, p := range split(i, d) {
			text, _ := withoutPages(p)
			text = p.Heading + "\n" + text
			src := source{passage: p, terms: termSet(text), numbers: map[string]bool{}}
			for _, n := range numbers(text) {
				src.numbers[strings.Join(n, "")] = true
				for _, part := range n {
					src.numbers[part] = true
				}
			}
			if i < len(v.Passages) {
				src.vector = v.Passages[i][p.Ord]
			}
			sources = append(sources, src)
		}
	}

	out := make([][]Candidate, len(ss))
	for i, s := range ss {
		terms, wanted := termSet(s.Text), numbers(s.Text)
		var vector []float32
		if i < len(v.Sentences) {
			vector = v.Sentences[i]
		}
	next:
		for _, src := range sources {
			for _, n := range wanted {
				if !src.numbers[strings.Join(n, "")] {
					continue next
				}
			}
			c := Candidate{Passage: src.passage}
			if len(terms) > 0 {
				c.Share = float64(shared(terms, src.terms)) / float64(len(terms))
			}
			if len(vector) > 0 && len(vector) == len(src.vector) {
				c.Vector, c.Cosine = true, float64(dot(vector, src.vector))
			}
			out[i] = append(out[i], c)
		}
	}
	return out
}

// Best is the candidate furthest over its limit; false when none reaches it.
func Best(cs []Candidate, l Limits) (Passage, bool) {
	best, most := -1, -scoreSlack
	for i := range cs {
		over := cs[i].Share - l.Keywords
		if cs[i].Vector {
			over = (1-l.Words)*cs[i].Cosine + l.Words*cs[i].Share - l.Meaning
		}
		if best < 0 && over >= most || over > most+scoreSlack {
			best, most = i, over
		}
	}
	if best < 0 {
		return Passage{}, false
	}
	return cs[best].Passage, true
}

// Links is the stretches of answer, given each sentence's passage (nil = none): the parts of a sentence that say what
// the passage says and question doesn't, or all of a sentence that has no such part, without its label.
func Links(question, answer string, ss []sentences.Sentence, docs []Doc, best []*Passage) []Link {
	ss = ss[:min(len(ss), len(best))]
	asked := wordSet(question)
	found := make([][]span, len(ss))
	for i, s := range ss {
		if best[i] != nil {
			_, _, near := closest(*best[i], termSet(s.Text))
			found[i] = parts(s, near, asked)
		}
	}

	var out []Link
	for i := 0; i < len(ss); i++ {
		p := best[i]
		if p == nil {
			continue
		}
		stretches, terms := found[i], termSet(ss[i].Text)
		if stretches == nil {
			from, _ := afterLabel(ss[i])
			for ; i+1 < len(ss); i++ {
				next, q := ss[i+1], best[i+1]
				if q == nil || q.Doc != p.Doc || q.Ord != p.Ord || found[i+1] != nil || next.Block != ss[i].Block ||
					strings.TrimSpace(answer[ss[i].To:next.From]) != "" {
					break
				}
				if _, labelled := afterLabel(next); labelled {
					break
				}
				for t := range termSet(next.Text) {
					terms[t] = true
				}
			}
			stretches = []span{{from, ss[i].To}}
		}
		text, page, _ := closest(*p, terms)
		file := docs[p.Doc].Text
		for _, s := range stretches {
			out = append(out, Link{
				From: units(answer[:s.from]), To: units(answer[:s.to]),
				DocID: p.DocID, Page: page,
				At: units(file[:p.From]), Len: units(file[p.From:p.To]),
				Text: text,
			})
		}
	}
	return out
}

// closest is p's text from the line that shares the most of terms on, the page of that line, and in near the line alone
// with the ones before and after it.
func closest(p Passage, terms map[string]bool) (text string, page int, near string) {
	text, pages := withoutPages(p)
	lines := strings.Split(text, "\n")
	start, page, most := 0, p.Page, -1
	at := 0
	for i, line := range lines {
		for _, piece := range pieces(line) {
			if n := shared(terms, termSet(piece)); n > most {
				start, page, most = at, pages[i], n
				beside := slices.Clone(lines[max(i-1, 0):min(i+2, len(lines))])
				beside[min(i, 1)] = piece
				near = strings.Join(beside, "\n")
			}
			at += len(piece)
		}
		at++
	}
	text = text[start:]
	n := 0
	for i := range text {
		if n == maxLinkText {
			text = text[:i]
			break
		}
		n++
	}
	return strings.TrimSpace(text), page, near
}

// withoutPages is p's text without its page lines, and the page each line left is on.
func withoutPages(p Passage) (string, []int) {
	var lines []string
	var pages []int
	page := p.Page
	for _, line := range strings.Split(p.Text, "\n") {
		if n, ok := pageOf(line); ok {
			page = n
			continue
		}
		lines, pages = append(lines, line), append(pages, page)
	}
	if len(lines) == 0 {
		return "", []int{page} // as strings.Split cuts it: one empty line
	}
	return strings.Join(lines, "\n"), pages
}

// termSet is the different terms of s.
func termSet(s string) map[string]bool {
	set := map[string]bool{}
	for _, t := range passages.Terms(s) {
		set[t] = true
	}
	return set
}

// shared is how many of wanted are in held.
func shared(wanted, held map[string]bool) int {
	n := 0
	for t := range wanted {
		if held[t] {
			n++
		}
	}
	return n
}

// units is the length of s in UTF-16 units.
func units(s string) int {
	n := 0
	for _, r := range s {
		n++
		if r > 0xFFFF {
			n++
		}
	}
	return n
}

// numbers is the numbers of s without their separators, each as its parts between spaces: "12 300,5" is ["12" "3005"].
func numbers(s string) [][]string {
	var out [][]string
	for i := 0; i < len(s); {
		if !digit(s, i) {
			i++
			continue
		}
		part, plain, end := number(s, i)
		parts := []string{part}
		// Groups of thousands: 1 to 3 digits, then exactly 3 after each space.
		for plain && len(part) <= 3 {
			_, n := utf8.DecodeRuneInString(s[end:])
			if !groupSpace(s[end:]) || digits(s, end+n) != 3 {
				break
			}
			part, plain, end = number(s, end+n)
			parts = append(parts, part)
		}
		out = append(out, parts)
		i = end
	}
	return out
}

// number is the digits from i on, joined over one `.`, `,` or `'` between two of them; plain when none was there.
func number(s string, i int) (part string, plain bool, end int) {
	var b strings.Builder
	plain = true
	for {
		n := digits(s, i)
		b.WriteString(s[i : i+n])
		i += n
		if i >= len(s) || !strings.ContainsRune(".,'", rune(s[i])) || !digit(s, i+1) {
			return b.String(), plain, i
		}
		plain = false
		i++
	}
}

func digit(s string, i int) bool { return i < len(s) && s[i] >= '0' && s[i] <= '9' }

// digits is how many digits stand at i.
func digits(s string, i int) int {
	n := 0
	for digit(s, i+n) {
		n++
	}
	return n
}

func groupSpace(s string) bool {
	r, _ := utf8.DecodeRuneInString(s)
	return r == ' ' || r == '\u00a0' || r == '\u202f'
}

// pieces is the parts of a line that are compared by themselves: its sentences, with the space after them, when it is
// long.
func pieces(line string) []string {
	if utf8.RuneCountInString(line) <= longLine {
		return []string{line}
	}
	var out []string
	start := 0
	for i := 0; i < len(line); {
		if line[i] != '.' && line[i] != '!' && line[i] != '?' {
			i++
			continue
		}
		i++
		rest := strings.TrimLeftFunc(line[i:], unicode.IsSpace)
		if n := len(line) - i - len(rest); n > 0 && rest != "" {
			i += n
			out = append(out, line[start:i])
			start = i
		}
	}
	return append(out, line[start:])
}
