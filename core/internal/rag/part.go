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

// openings start a clause that names a subject or a source and says nothing about it, folded. English and Romanian, as
// the stop words.
var openings = []string{
	"regarding", "concerning", "as for", "as regards", "with regard to", "with regards to", "with respect to",
	"in regard to", "in regards to", "in terms of", "when it comes to", "based on", "according to",
	"in ceea ce priveste", "in privinta", "cu privire la", "referitor la", "cat despre", "cat priveste", "legat de",
	"conform", "potrivit", "pe baza", "in baza",
}

// span is a stretch of a text, in bytes.
type span struct{ from, to int }

// word is a run of letters and digits of a text.
type word struct {
	span
	term string // as passages.Terms has it, or a digit by itself; "" = a stop word or another single letter
}

func inWord(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }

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
		switch in := inWord(r); {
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
	var said, introduced []span
	for _, c := range clauses(s.Text, left) {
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
			p = span{signBefore(s.Text, p.from), signAfter(s.Text, p.to)}
			p = span{s.Places[p.from], s.Places[p.to-1] + 1}
			if introduces(s.Text, in) {
				introduced = append(introduced, p)
			} else {
				said = append(said, p)
			}
		}
	}
	if said == nil {
		return introduced // without a comma the fact is in the same clause: "According to the text the block is ..."
	}
	return said
}

// introduces says whether a clause, whose words are ws, starts with one of openings.
func introduces(text string, ws []word) bool {
	var start strings.Builder
	for _, w := range ws[:min(len(ws), 5)] { // the longest has 4 words
		start.WriteString(passages.Fold(text[w.from:w.to]))
		start.WriteByte(' ')
	}
	for _, o := range openings {
		if strings.HasPrefix(start.String(), o+" ") {
			return true
		}
	}
	return false
}

// afterLabel is where s goes on after its label, as a byte of the Markdown: s.From without a label, or when only signs
// follow it.
func afterLabel(s sentences.Sentence) (from int, labelled bool) {
	ws := words(s.Text)
	at := 0
	for _, c := range clauses(s.Text, ws) {
		if c.label {
			at, labelled = c.to, true
		}
	}
	if labelled {
		for _, w := range ws {
			if w.from > at {
				return s.Places[signBefore(s.Text, w.from)], true
			}
		}
	}
	return s.From, labelled
}

// signBefore is the start of the signs right before the number at i; i when no number starts there.
func signBefore(text string, i int) int {
	if !digit(text, i) {
		return i
	}
	for {
		r, n := utf8.DecodeLastRuneInString(text[:i])
		switch r {
		case '+', '-', '−':
			if joins, _ := utf8.DecodeLastRuneInString(text[:i-n]); inWord(joins) {
				return i // the hyphen of "S-58"
			}
		case '~', '€', '$', '£':
		default:
			return i
		}
		i -= n
	}
}

// signAfter is the end of the sign right after the number that ends at i, or one space further; i when there is none.
func signAfter(text string, i int) int {
	if !digit(text, i-1) {
		return i
	}
	rest := strings.TrimPrefix(text[i:], " ")
	r, n := utf8.DecodeRuneInString(rest)
	if !strings.ContainsRune("%‰°€$£", r) || digit(rest, n) { // "5 $3": the next number's
		return i
	}
	if r == '°' {
		for n < len(rest) {
			letter, size := utf8.DecodeRuneInString(rest[n:])
			if !unicode.IsLetter(letter) {
				break
			}
			n += size
		}
	}
	return len(text) - len(rest) + n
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

// clauses cuts text, whose words are ws.
func clauses(text string, ws []word) []clause {
	var out []clause
	start, labels := 0, 0
	next := 0      // the first word after the character
	space := false // before the character
	for i, r := range text {
		end := i + utf8.RuneLen(r)
		spaced := end < len(text) && text[end] == ' ' // Text has no other white space
		for next < len(ws) && ws[next].from <= i {
			next++
		}
		var cuts bool
		switch r {
		case ',':
			cuts = spaced && !inDate(text, ws, next)
		case ';', ':':
			cuts = spaced
		case '-':
			cuts = space && spaced
		case '–':
			cuts = space && spaced && !inRange(text, ws, next)
		case '—':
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

// inDate says whether the comma before ws[next] stands between a day and a year: "August 6, 1991".
func inDate(text string, ws []word, next int) bool {
	if next == 0 || next == len(ws) {
		return false
	}
	day, year := ws[next-1], ws[next]
	return text[day.to:year.from] == ", " &&
		day.to-day.from <= 2 && digits(text, day.from) == day.to-day.from && !decimal(text, day.from-1) &&
		year.to-year.from == 4 && digits(text, year.from) == 4 && !decimal(text, year.to)
}

// decimal says whether the character at i joins two parts of a number.
func decimal(text string, i int) bool {
	return i > 0 && digit(text, i-1) && digit(text, i+1) && strings.IndexByte(".,'", text[i]) >= 0
}

// inRange says whether the dash before ws[next] stands between two numbers, the first with or without its unit.
func inRange(text string, ws []word, next int) bool {
	if next == 0 || next == len(ws) || !digit(text, ws[next].from) {
		return false
	}
	first := next - 1
	if !digit(text, ws[first].from) {
		if first--; first < 0 || !digit(text, ws[first].from) || !signs(text[ws[first].to:ws[first+1].from]) {
			return false
		}
	}
	return signs(strings.Replace(text[ws[next-1].to:ws[next].from], "–", "", 1))
}

// signs says whether only spaces and a number's signs are in text.
func signs(text string) bool { return strings.Trim(text, " %‰°€$£+-−~") == "" }
