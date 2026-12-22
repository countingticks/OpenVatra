// Package passages cuts extracted page text into heading-labelled passages, turns text into search terms and
// scores passages against a query with BM25. It uses the standard library only.
package passages

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// Sizes in runes, about 100 to 400 tokens at budget's 3.5 characters per token.
const (
	target = 1000
	maxLen = 1400
	minLen = 350
)

// Passage is a stretch of a page. Heading is the heading trail where it starts ("# A › ## B"), including the
// passage's own heading line when it begins with one.
type Passage struct {
	Index         int
	Heading, Text string
}

// item is one line (or piece of a long line) on its way into a passage.
type item struct {
	text    string
	level   int // 1-6 for a heading line, else 0
	heading bool
}

// Split cuts the text of web.Extract (lines joined by "\n") into passages of about target runes.
func Split(text string) []Passage {
	var out []Passage
	var trail []trailEntry
	var lines []string
	size := 0
	heading := ""
	flush := func() {
		if len(lines) > 0 {
			out = append(out, Passage{Heading: heading, Text: strings.Join(lines, "\n")})
		}
		lines, size = nil, 0
	}
	for _, it := range items(text) {
		if it.heading {
			flush()
			for len(trail) > 0 && trail[len(trail)-1].level >= it.level {
				trail = trail[:len(trail)-1]
			}
			trail = append(trail, trailEntry{it.level, it.text})
			heading = joinTrail(trail)
		} else if n := utf8.RuneCountInString(it.text); len(lines) > 0 && size+1+n > target {
			flush()
		}
		n := utf8.RuneCountInString(it.text)
		if len(lines) > 0 {
			size++
		}
		lines = append(lines, it.text)
		size += n
	}
	flush()
	if len(out) == 0 {
		return nil
	}
	out = join(out)
	for i := range out {
		out[i].Index = i
	}
	return out
}

type trailEntry struct {
	level int
	line  string
}

func joinTrail(t []trailEntry) string {
	parts := make([]string, len(t))
	for i, e := range t {
		parts[i] = e.line
	}
	return strings.Join(parts, " › ")
}

// items trims the lines, drops empty ones and cuts the long ones.
func items(text string) []item {
	var out []item
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		level := headingLevel(line)
		for i, piece := range cut(line) {
			out = append(out, item{text: piece, level: level, heading: level > 0 && i == 0})
		}
	}
	return out
}

func headingLevel(line string) int {
	n := 0
	for n < len(line) && line[n] == '#' {
		n++
	}
	if n >= 1 && n <= 6 && n < len(line) && line[n] == ' ' {
		return n
	}
	return 0
}

// cut splits a line over maxLen at the last sentence end, else the last whitespace, else at maxLen.
func cut(line string) []string {
	r := []rune(line)
	if len(r) <= maxLen {
		return []string{line}
	}
	var out []string
	for len(r) > maxLen {
		at := cutAt(r)
		if piece := strings.TrimSpace(string(r[:at])); piece != "" {
			out = append(out, piece)
		}
		// The line comes trimmed, so only the start of the rest can hold spaces.
		for r = r[at:]; len(r) > 0 && unicode.IsSpace(r[0]); {
			r = r[1:]
		}
	}
	if len(r) > 0 {
		out = append(out, string(r))
	}
	return out
}

func cutAt(r []rune) int {
	for j := maxLen - 1; j > 0; j-- {
		if (r[j] == '.' || r[j] == '!' || r[j] == '?') && unicode.IsSpace(r[j+1]) {
			return j + 1
		}
	}
	for k := maxLen; k > 0; k-- {
		if unicode.IsSpace(r[k]) {
			return k
		}
	}
	return maxLen
}

// join merges each passage under minLen into the next one with the same Heading, else the previous one. It reuses ps.
func join(ps []Passage) []Passage {
	short := func(p Passage) bool { return utf8.RuneCountInString(p.Text) < minLen }
	out := ps[:0] // never longer than what was read of ps
	for i := 0; i < len(ps); i++ {
		p := ps[i]
		for short(p) && i+1 < len(ps) && ps[i+1].Heading == p.Heading {
			i++
			p.Text += "\n" + ps[i].Text
		}
		if last := len(out) - 1; short(p) && last >= 0 && out[last].Heading == p.Heading {
			out[last].Text += "\n" + p.Text
			continue
		}
		out = append(out, p)
	}
	return out
}
