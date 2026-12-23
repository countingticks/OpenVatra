package main

import (
	"fmt"
	"slices"

	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/sentences"
)

// linkCase is one marked sentence with what it can be linked with.
type linkCase struct {
	question question
	text     string
	fits     []string
	meaning  []rag.Candidate // with vectors
	keywords []rag.Candidate // without
	answer   string          // that sentence is in
	sentence sentences.Sentence
	docs     []rag.Doc
}

// cases is every marked sentence, or what keeps the set from being measured.
func (s *set) cases(embedModel string) (out []linkCase, problems []string) {
	model, err := s.embedModel(embedModel)
	if err != nil {
		return nil, []string{err.Error()}
	}
	missing := map[string]bool{}
	vector := func(text, name string) []float32 {
		v, err := decode(s.vectors[model][hash(text)])
		if err != nil && !missing[name] {
			missing[name] = true
			problems = append(problems, name+": no vector of "+model)
		}
		return v
	}

	for _, q := range s.questions {
		a, ok := s.answers[q.ID]
		if !ok {
			problems = append(problems, q.ID+": no answer recorded")
			continue
		}
		ss := rag.LinkSentences(a.Answer)
		if len(ss) != len(a.Sentences) {
			problems = append(problems, fmt.Sprintf("%s: %d sentences recorded, the answer has %d now", q.ID, len(a.Sentences), len(ss)))
			continue
		}
		docs := s.docsOf(q)
		v := rag.LinkVectors{Sentences: make([][]float32, len(ss)), Passages: make([]map[int][]float32, len(docs))}
		for i, name := range q.Files {
			v.Passages[i] = map[int][]float32{}
			for _, p := range s.passages[name] {
				v.Passages[i][p.Ord] = vector(embedded(p), place(p))
			}
		}
		for i, m := range a.Sentences {
			name := fmt.Sprintf("%s, sentence %d", q.ID, i+1)
			if m.Text != ss[i].Text {
				problems = append(problems, fmt.Sprintf("%s: recorded as %q, now %q", name, m.Text, ss[i].Text))
			}
			if m.Fits == nil {
				problems = append(problems, name+": not marked")
			}
			for _, fit := range m.Fits {
				if p, ok := s.passage(fit); !ok || !slices.Contains(q.Files, p.DocID) {
					problems = append(problems, name+": no passage "+fit)
				}
			}
			v.Sentences[i] = vector(m.Text, name)
		}
		meaning, keywords := rag.Candidates(ss, docs, v), rag.Candidates(ss, docs, rag.LinkVectors{})
		for i, m := range a.Sentences {
			out = append(out, linkCase{q, m.Text, m.Fits, meaning[i], keywords[i], a.Answer, ss[i], docs})
		}
	}
	return out, problems
}

type outcome byte

const (
	unlinked outcome = iota
	wrong
	right
)

// judge links one sentence by itself.
func judge(cs []rag.Candidate, fits []string, l rag.Limits) (outcome, rag.Passage) {
	p, ok := rag.Best(cs, l)
	switch {
	case !ok:
		return unlinked, p
	case slices.Contains(fits, place(p)):
		return right, p
	default:
		return wrong, p
	}
}

// tally counts sentences. A passage fits `fitting` of them.
type tally struct{ links, wrong, fitting int }

func (t *tally) add(o outcome, fits []string) {
	if o != unlinked {
		t.links++
	}
	if o == wrong {
		t.wrong++
	}
	if len(fits) > 0 {
		t.fitting++
	}
}

func (t tally) sum(o tally) tally {
	return tally{t.links + o.links, t.wrong + o.wrong, t.fitting + o.fitting}
}

func (t tally) right() int { return t.links - t.wrong }

// method is one of the two ways to score, with the limits it is tried with.
type method struct {
	name       string
	candidates func(linkCase) []rag.Candidate
	grid       []rag.Limits // the one to prefer among equals first
	describe   func(rag.Limits) string
}

var byMeaning = method{
	name:       "meaning and keywords",
	candidates: func(c linkCase) []rag.Candidate { return c.meaning },
	grid:       meaningGrid(),
	describe:   func(l rag.Limits) string { return fmt.Sprintf("words %.2f, limit %.2f", l.Words, l.Meaning) },
}

var byKeywords = method{
	name:       "keywords alone",
	candidates: func(c linkCase) []rag.Candidate { return c.keywords },
	grid:       keywordsGrid(),
	describe:   func(l rag.Limits) string { return fmt.Sprintf("limit %.2f", l.Keywords) },
}

func meaningGrid() []rag.Limits {
	var out []rag.Limits
	for limit := 100; limit >= 0; limit-- {
		for words := range 21 {
			out = append(out, rag.Limits{Words: float64(words) / 20, Meaning: float64(limit) / 100})
		}
	}
	return out
}

func keywordsGrid() []rag.Limits {
	var out []rag.Limits
	for limit := 100; limit >= 0; limit-- {
		out = append(out, rag.Limits{Keywords: float64(limit) / 100})
	}
	return out
}

// trial is every sentence's outcome with every limit of a method's grid.
type trial struct {
	method   method
	cases    []linkCase
	outcomes [][]outcome // by limits, then case
}

func (m method) try(cases []linkCase) trial {
	t := trial{m, cases, make([][]outcome, len(m.grid))}
	for i, l := range m.grid {
		t.outcomes[i] = make([]outcome, len(cases))
		for j, c := range cases {
			t.outcomes[i][j], _ = judge(m.candidates(c), c.fits, l)
		}
	}
	return t
}

func (t trial) tally(limits int, use func(linkCase) bool) tally {
	var sum tally
	for i, c := range t.cases {
		if use(c) {
			sum.add(t.outcomes[limits][i], c.fits)
		}
	}
	return sum
}

// best is the position in the grid of the limits that find the most with at most 1 wrong link in 20, among the cases
// used.
func (t trial) best(use func(linkCase) bool) int {
	best, most := 0, -1
	for i := range t.method.grid {
		if sum := t.tally(i, use); sum.wrong*20 <= sum.links && sum.right() > most {
			best, most = i, sum.right()
		}
	}
	return best
}

// others is the result when each file's answers are linked with the limits that the answers without that file choose:
// what the limits are worth on a file that didn't help to choose them.
func (t trial) others() tally {
	var sum tally
	var done []string
	for _, c := range t.cases {
		file := c.question.Files[0]
		if slices.Contains(done, file) {
			continue
		}
		done = append(done, file)
		limits := t.best(func(c linkCase) bool { return !slices.Contains(c.question.Files, file) })
		sum = sum.sum(t.tally(limits, func(c linkCase) bool { return c.question.Files[0] == file }))
	}
	return sum
}
