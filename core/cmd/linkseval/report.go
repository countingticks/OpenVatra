package main

import (
	"fmt"
	"io"
	"math/rand"
	"strings"
	"text/tabwriter"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/sentences"
)

// groups are the rows of a table.
var groups = []struct {
	name string
	has  func(linkCase) bool
}{
	{"all", func(linkCase) bool { return true }},
	{"en", func(c linkCase) bool { return c.question.Language == "en" }},
	{"ro", func(c linkCase) bool { return c.question.Language == "ro" }},
	{"mixed", func(c linkCase) bool { return c.question.Mixed }},
}

func writeReport(w io.Writer, cases []linkCase) {
	fmt.Fprintf(w, "linkseval: %d sentences\n", len(cases))
	for _, m := range []method{byMeaning, byKeywords} {
		fmt.Fprintf(w, "\n%s, set limits (%s)\n", m.name, m.describe(rag.LinkLimits))
		wrongLinks := writeTable(w, m, cases, rag.LinkLimits, nil)
		fmt.Fprintf(w, "\nwrong links: %d\n", len(wrongLinks))
		for _, line := range wrongLinks {
			fmt.Fprintln(w, line)
		}

		t := m.try(cases)
		best := m.grid[t.best(groups[0].has)]
		others := t.others()
		fmt.Fprintf(w, "\n%s, best limits (%s)\n", m.name, m.describe(best))
		writeTable(w, m, cases, best, &others)
	}
}

// writeTable prints the groups' results with l, then others as a last row when there is one, and returns the wrong
// links, one line each.
func writeTable(w io.Writer, m method, cases []linkCase, l rag.Limits, others *tally) []string {
	var wrongLinks []string
	sums := make([]tally, len(groups))
	for _, c := range cases {
		o, p := judge(m.candidates(c), c.fits, l)
		for i, g := range groups {
			if g.has(c) {
				sums[i].add(o, c.fits)
			}
		}
		if o == wrong {
			fits := "none"
			if len(c.fits) > 0 {
				fits = strings.Join(c.fits, " ")
			}
			wrongLinks = append(wrongLinks, fmt.Sprintf("  %s: %q got %s, fits %s", c.question.ID, c.text, place(p), fits))
		}
	}
	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "\tlinks\twrong\tfound")
	for i, g := range groups {
		writeRow(tw, g.name, sums[i])
	}
	if others != nil {
		writeRow(tw, "limits chosen without the file", *others)
	}
	tw.Flush()
	return wrongLinks
}

func writeRow(w io.Writer, name string, t tally) {
	fmt.Fprintf(w, "%s\t%d\t%s\t%s\n", name, t.links, share(t.wrong, t.links), share(t.right(), t.fitting))
}

func share(n, of int) string {
	if of == 0 {
		return "-"
	}
	return fmt.Sprintf("%.1f%% (%d/%d)", 100*float64(n)/float64(of), n, of)
}

// linkedText is how many characters of a linked passage --parts prints.
const linkedText = 200

// writeParts prints how much of the sentences linked by meaning turns grey, by language, then n of them drawn at random
// with their grey parts in [[ ]].
func writeParts(w io.Writer, cases []linkCase, n int, seed int64) {
	type drawn struct {
		linkCase
		shown, text string
	}
	type sum struct{ links, parted, grey, length int }
	byLanguage := groups[:3]
	sums := make([]sum, len(byLanguage))
	var all []drawn
	for _, c := range cases {
		p, ok := rag.Best(c.meaning, rag.LinkLimits)
		if !ok {
			continue
		}
		shown, grey, text := c.parts(p)
		all = append(all, drawn{c, shown, text})
		for i, g := range byLanguage {
			if !g.has(c) {
				continue
			}
			sums[i].links++
			if grey > 0 {
				sums[i].parted++
				sums[i].grey += grey
				sums[i].length += utf8.RuneCountInString(c.answer[c.sentence.From:c.sentence.To])
			}
		}
	}

	tw := tabwriter.NewWriter(w, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "\tlinked\twith a part\tgrey in those")
	for i, g := range byLanguage {
		s := sums[i]
		fmt.Fprintf(tw, "%s\t%d\t%s\t%s\n", g.name, s.links, share(s.parted, s.links), share(s.grey, s.length))
	}
	tw.Flush()

	r := rand.New(rand.NewSource(seed))
	r.Shuffle(len(all), func(i, j int) { all[i], all[j] = all[j], all[i] })
	for i, d := range all[:min(n, len(all))] {
		fmt.Fprintf(w, "\n=== %d. (%s) %s\n%s\n--- %s\n", i+1, d.question.ID, d.question.Question, d.shown, d.text)
	}
}

// parts is the case's sentence linked with p: its Markdown with the grey parts in [[ ]], or all of it when it has none,
// how many characters the parts have, and the start of the link's text.
func (c linkCase) parts(p rag.Passage) (shown string, grey int, text string) {
	// A sentence without a part is linked from its start to its end: with both at the same place, that link is empty.
	s := c.sentence
	s.To = s.From
	links := rag.Links(c.question.Question, c.answer, []sentences.Sentence{s}, c.docs, []*rag.Passage{&p})

	units := utf16.Encode([]rune(c.answer))
	cut := func(from, to int) string { return string(utf16.Decode(units[from:to])) }
	at := len(utf16.Encode([]rune(c.answer[:c.sentence.From])))
	end := at + len(utf16.Encode([]rune(c.answer[c.sentence.From:c.sentence.To])))
	var b strings.Builder
	for _, l := range links {
		part := cut(l.From, l.To)
		if part == "" {
			break
		}
		b.WriteString(cut(at, l.From) + "[[" + part + "]]")
		grey += utf8.RuneCountInString(part)
		at = l.To
	}
	b.WriteString(cut(at, end))
	shown = b.String()
	if grey == 0 {
		shown = "[[" + shown + "]]"
	}
	start := []rune(links[0].Text)
	return shown, grey, string(start[:min(linkedText, len(start))])
}

// writeUnmarked prints what is needed to mark the sentences without marks. It doesn't say what the matcher would pick,
// so that can't lead the marks.
func writeUnmarked(w io.Writer, s *set) {
	for _, q := range s.questions {
		a := s.answers[q.ID]
		var open []string
		for i, m := range a.Sentences {
			if m.Fits == nil {
				open = append(open, fmt.Sprintf("%d. %s", i+1, m.Text))
			}
		}
		if len(open) == 0 {
			continue
		}
		fmt.Fprintf(w, "=== %s\n%s\n", q.ID, q.Question)
		for _, name := range q.Files {
			for _, p := range s.passages[name] {
				writePassage(w, p)
			}
		}
		fmt.Fprintf(w, "\n--- sentences of %s\n%s\n\n", q.ID, strings.Join(open, "\n"))
	}
}

func writePassage(w io.Writer, p rag.Passage) {
	fmt.Fprintf(w, "\n--- %s\n", place(p))
	if p.Heading != "" {
		fmt.Fprintf(w, "[%s]\n", p.Heading)
	}
	fmt.Fprintln(w, p.Text)
}

// writeSample prints n marked sentences, half of them with a passage when there are enough of both, for somebody else
// to check the marks.
func writeSample(w io.Writer, s *set, n int, seed int64) {
	type drawn struct {
		id string
		mark
	}
	var with, without []drawn
	for _, q := range s.questions {
		for _, m := range s.answers[q.ID].Sentences {
			switch {
			case m.Fits == nil:
			case len(m.Fits) > 0:
				with = append(with, drawn{q.ID, m})
			default:
				without = append(without, drawn{q.ID, m})
			}
		}
	}
	r := rand.New(rand.NewSource(seed))
	shuffle := func(ds []drawn) { r.Shuffle(len(ds), func(i, j int) { ds[i], ds[j] = ds[j], ds[i] }) }
	shuffle(with)
	shuffle(without)
	half := min((n+1)/2, len(with))
	none := min(n-half, len(without))
	half = min(n-none, len(with)) // more of these when there are too few of the others
	picked := append(with[:half:half], without[:none]...)
	shuffle(picked)
	for i, d := range picked {
		fmt.Fprintf(w, "=== %d. (%s) %s\n", i+1, d.id, d.Text)
		if len(d.Fits) == 0 {
			fmt.Fprintln(w, "none")
		}
		for _, name := range d.Fits {
			if p, ok := s.passage(name); ok {
				writePassage(w, p)
			} else {
				fmt.Fprintf(w, "\n--- %s\nno such passage\n", name)
			}
		}
		fmt.Fprintln(w)
	}
}
