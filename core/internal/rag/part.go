package rag

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/passages"
	"github.com/countingticks/openvatra/core/internal/sentences"
)

const (
	// minNewWords is how many new words a part needs when none of them is a number.
	minNewWords = 2
	// maxTail is how many words may be left of a clause for its part to go on to the last of them.
	maxTail = 2
)

// span is a stretch of a text, in bytes.
type span struct{ from, to int }

// word is a run of letters and digits of a text.
type word struct {
	span
	term string // as passages.Terms has it, or a digit by itself; "" = a stop word or another single letter
}

func words(text string) []word {
	var out []word
	add := func(from, to int) {
		w := word{span: span{from, to}}
		if terms := passages.Terms(text[from:to]); len(terms) > 0 {
			w.term = terms[0]
		} else if r, n := utf8.DecodeRuneInString(text[from:to]); unicode.IsDigit(r) && n == to-from {
			w.term = text[from:to] // it can be all that a sentence says: "3 floors"
		}
		out = append(out, w)
	}
	start := -1
	for i, r := range text {
		switch in := unicode.IsLetter(r) || unicode.IsDigit(r); {
		case in && start < 0:
			start = i
		case !in && start >= 0:
			add(start, i)
			start = -1
		}
	}
	if start >= 0 {
		add(start, len(text))
	}
	return out
}

// wordSet is the different terms of text's words.
func wordSet(text string) map[string]bool {
	set := map[string]bool{}
	for _, w := range words(text) {
		if w.term != "" {
			set[w.term] = true
		}
	}
	return set
}

// parts is the stretches of s that say what lines say and question doesn't, as bytes of the Markdown; nil = no such
// part.
func parts(s sentences.Sentence, lines string, question map[string]bool) []span {
	held := wordSet(lines)
	left := words(s.Text)
	var out []span
	for _, c := range clauses(s.Text) {
		n := 0
		for n < len(left) && left[n].from < c.to {
			n++
		}
		in := left[:n]
		left = left[n:]
		if c.label {
			continue
		}
		if p, ok := part(in, held, question); ok {
			out = append(out, span{s.Places[p.from], s.Places[p.to-1] + 1})
		}
	}
	return out
}

// part is the run of a clause's words that says the most new things.
func part(ws []word, held, question map[string]bool) (span, bool) {
	weigh := func(w word) int {
		switch {
		case w.term == "" || question[w.term]:
			return 0
		case held[w.term]:
			return 1
		default:
			return -1
		}
	}
	first, last, most := -1, -1, 0
	sum, start, low := 0, 0, 0 // low is the least sum before a word, start the last word it stands before
	for i, w := range ws {
		if sum <= low {
			start, low = i, sum
		}
		weight := weigh(w)
		sum += weight
		if weight == 1 && (sum-low > most || sum-low == most && i-start < last-first) {
			first, last, most = start, i, sum-low
		}
	}
	if first < 0 {
		return span{}, false
	}
	found, number := 0, false
	for _, w := range ws[first : last+1] {
		if weigh(w) == 1 {
			r, _ := utf8.DecodeRuneInString(w.term)
			found, number = found+1, number || unicode.IsDigit(r)
		}
	}
	if found < minNewWords && !number {
		return span{}, false
	}
	if len(ws)-1-last <= maxTail {
		last = len(ws) - 1
	}
	return span{ws[first].from, ws[last].to}, true
}

// clause is a stretch of a sentence that no comma, colon, bracket or dash cuts.
type clause struct {
	span
	label bool // it stands before the sentence's last colon
}

func clauses(text string) []clause {
	var out []clause
	start, labels := 0, 0
	space := false // before the character
	for i, r := range text {
		end := i + utf8.RuneLen(r)
		spaced := end < len(text) && text[end] == ' ' // Text has no other white space
		var cuts bool
		switch r {
		case ',', ';', ':':
			cuts = spaced
		case '-':
			cuts = space && spaced
		case '–', '—':
			cuts = true
		default:
			cuts = strings.ContainsRune("()[]{}", r)
		}
		if cuts {
			out = append(out, clause{span: span{start, i}})
			start = end
			if r == ':' {
				labels = len(out)
			}
		}
		space = r == ' '
	}
	out = append(out, clause{span: span{start, len(text)}})
	for i := range out[:labels] {
		out[i].label = true
	}
	return out
}
