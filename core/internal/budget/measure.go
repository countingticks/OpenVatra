package budget

import (
	"slices"

	"github.com/countingticks/openvatra/core/internal/provider"
)

// pieces are the texts and images a plan's numbers are made of, with what Assemble estimated them at.
type pieces struct {
	fixed, system string // the fixed prompt; the whole system message, which holds the summary too
	fixedCost     int    // Parts.System
	summaryCost   int
	msgs          []msgPiece

	// The blocks of the last message; "" = not in it.
	search, passages, project, recall string

	known     int // Known.PromptTokens when knownUsed: it stands for everything before msgs[knownAt]
	knownUsed bool
	knownAt   int
}

// msgPiece is a message as sent.
type msgPiece struct {
	text   string // the last message's blocks included
	cost   int    // sentMsg.cost: its markers and images included, passages and recall not
	files  string // the block of its whole files, in text; "" = none
	images []Image
}

// Texts are the texts whose sizes decide the plan, each once: the fixed prompt, the system message when a summary makes it
// longer, and of each message that is sent its text without files and results, and each file's block; then the results
// block. A text estimated at over twice Room is left out: whatever it counts, it doesn't fit.
func (in Input) Texts(w Window) []string {
	texts := []string{in.Fixed, systemText(in)}
	window := imageWindow(in.Messages, in.Vision)
	for i, m := range in.Messages {
		if _, ok := sentText(m, window[i]); !ok {
			continue
		}
		texts = append(texts, textWithoutFiles(m, window[i]))
		for _, f := range m.Files {
			texts = append(texts, FileBlock(f.Name, f.Text))
		}
	}
	if n := len(in.Messages); n > 0 && sentUser(in.Messages[n-1]) {
		texts = append(texts, in.Search)
	}
	return countable(texts, w)
}

// FileTexts are those of Texts that decide which files are whole (MarkSearched); nil when no sent message has a file.
func (in Input) FileTexts(w Window) []string {
	var files []string
	for _, m := range in.Messages {
		if !sentUser(m) {
			continue
		}
		for _, f := range m.Files {
			if !f.Gone {
				files = append(files, FileBlock(f.Name, f.Text))
			}
		}
	}
	if len(files) == 0 {
		return nil
	}
	texts := append([]string{in.Fixed}, files...)
	if n := len(in.Messages); sentUser(in.Messages[n-1]) {
		texts = append(texts, textWithoutFiles(in.Messages[n-1], imageWindow(in.Messages, in.Vision)[n-1]), in.Search)
	}
	return countable(texts, w)
}

// countable is texts, each once, without those estimated at over twice Room.
func countable(texts []string, w Window) []string {
	return slices.DeleteFunc(distinct(texts), func(t string) bool { return EstimateTokens(t) > 2*w.Room })
}

// Counts is what was counted of a plan. What is missing is estimated.
type Counts struct {
	Texts  map[string]int
	Images map[string]int // by id
	Total  int            // the whole prompt; 0 = not counted
	Rest   int            // the whole prompt less its system text, for when only that isn't counted; 0 = not counted
}

// Measured is a plan's numbers: System + Messages + Search + Files of Parts is Tokens. Estimated is as in chat.context:
// the numbers above 0 that are estimates or hold one, in the contract's order; never nil.
type Measured struct {
	Tokens    int
	Parts     Parts
	Estimated []string
}

// Texts are the texts of the parts, each once: the fixed prompt, the whole system message, and each block of files,
// passages and results.
func (p Plan) Texts() []string {
	texts := []string{p.pieces.fixed, p.pieces.system}
	for _, m := range p.pieces.msgs {
		texts = append(texts, m.files)
	}
	return distinct(append(texts, p.pieces.search, p.pieces.passages, p.pieces.project, p.pieces.recall))
}

// MessageTexts are the texts of the messages as sent, each once. Needed only while the whole prompt isn't counted.
func (p Plan) MessageTexts() []string {
	texts := make([]string, len(p.pieces.msgs))
	for i, m := range p.pieces.msgs {
		texts[i] = m.text
	}
	return distinct(texts)
}

// Images are the images sent as images, each id once.
func (p Plan) Images() []Image {
	var out []Image
	for _, m := range p.pieces.msgs {
		for _, img := range m.images {
			if !slices.ContainsFunc(out, func(o Image) bool { return o.ID == img.ID }) {
				out = append(out, img)
			}
		}
	}
	return out
}

// distinct is texts without the empty ones and those already in it.
func distinct(texts []string) []string {
	seen := make(map[string]bool, len(texts))
	return slices.DeleteFunc(texts, func(t string) bool {
		skip := t == "" || seen[t]
		seen[t] = true
		return skip
	})
}

// tally is the size of a part, or of one of its pieces: what was counted of it and what is an estimate.
type tally struct {
	counted, guessed int
	estimate         bool // some of it wasn't counted
}

func (t tally) tokens() int { return t.counted + t.guessed }

func (t *tally) add(o tally) {
	t.counted, t.guessed, t.estimate = t.counted+o.counted, t.guessed+o.guessed, t.estimate || o.estimate
}

// of is one piece: counted when ok, else estimated at guess.
func of(counted int, ok bool, guess int) tally {
	if ok {
		return tally{counted: counted}
	}
	return tally{guessed: guess, estimate: true}
}

func (c Counts) text(text string) tally {
	if text == "" {
		return tally{}
	}
	n, ok := c.Texts[text]
	return of(n, ok, EstimateTokens(text))
}

// more is how much more than its estimate a text takes; 0 when it isn't counted.
func (c Counts) more(text string) int {
	n, ok := c.Texts[text]
	if !ok || text == "" {
		return 0
	}
	return n - EstimateTokens(text)
}

// filesMore is more of the blocks of m's whole files.
func (c Counts) filesMore(m Message) int {
	sum := 0
	for _, f := range m.Files {
		if !f.Searched {
			sum += c.more(FileBlock(f.Name, f.Text))
		}
	}
	return sum
}

func (c Counts) images(images []Image) tally {
	var sum tally
	for _, img := range images {
		n, ok := c.Images[img.ID]
		sum.add(of(n, ok, ImageTokens))
	}
	return sum
}

// Measure is the plan's size and parts by c, with an estimate for whatever c doesn't hold.
//
// With the total counted, the messages get what the other parts leave, so the template's markers and the summary count
// there; estimates that don't fit are shrunk, as the total is right and they aren't. Without it the total is
// the rest's count beside the system text's size, or else Assemble's, with each count in place of the estimate it holds.
func (p Plan) Measure(c Counts) Measured {
	s := p.pieces
	n, ok := c.Texts[s.fixed]
	system := of(n, ok, s.fixedCost)
	search, passages, project, recall := c.text(s.search), c.text(s.passages), c.text(s.project), c.text(s.recall)
	var whole []tally // the pieces of the files part that are neither passages nor the project's
	for _, m := range s.msgs {
		whole = append(whole, c.text(m.files), c.images(m.images))
	}
	parts := func() (sum tally) {
		for _, t := range append([]tally{system, search, passages, project}, whole...) {
			sum.add(t)
		}
		return sum
	}

	others := parts()
	total := c.Total
	if total == 0 {
		if c.Rest > 0 {
			total = c.Rest + system.tokens() + s.summaryCost
		} else {
			total = p.sum(c)
		}
		total = max(total, others.tokens())
	} else if over := others.tokens() - total; over > 0 {
		// Counted parts alone never pass a counted total; if they did, the parts must still add up to it.
		total = max(total, others.counted)
		room := total - others.counted
		shrink := func(t *tally) {
			if t.guessed > 0 {
				t.guessed = t.guessed * room / others.guessed
			}
		}
		for _, t := range []*tally{&system, &search, &passages, &project} {
			shrink(t)
		}
		for i := range whole {
			shrink(&whole[i])
		}
	}

	files := passages
	files.add(project)
	for _, t := range whole {
		files.add(t)
	}
	m := Measured{Tokens: total, Estimated: []string{}, Parts: Parts{
		System: system.tokens(), Search: search.tokens(), Files: files.tokens(), MessageCount: len(s.msgs),
		Passages: passages.tokens(), Project: project.tokens(),
	}}
	m.Parts.Messages = total - m.Parts.System - m.Parts.Search - m.Parts.Files
	m.Parts.Recall = min(recall.tokens(), m.Parts.Messages)

	guessed := c.Total == 0
	for _, n := range []struct {
		name     string
		tokens   int
		estimate bool
	}{
		{"used", total, guessed},
		{"system", m.Parts.System, system.estimate},
		{"messages", m.Parts.Messages, guessed || others.estimate},
		{"search", m.Parts.Search, search.estimate},
		{"files", m.Parts.Files, files.estimate},
	} {
		if n.estimate && n.tokens > 0 {
			m.Estimated = append(m.Estimated, n.name)
		}
	}
	return m
}

// sum is the plan's size while the whole prompt isn't counted: Assemble's sum with a count in place of each estimate.
func (p Plan) sum(c Counts) int {
	s := p.pieces
	from, tokens := s.knownAt, s.known
	if !s.knownUsed {
		from = 0
		if n, ok := c.Texts[s.system]; ok {
			tokens = n + perMessageTokens
		} else {
			tokens = s.fixedCost + s.summaryCost
			if n, ok := c.Texts[s.fixed]; ok {
				tokens = n + perMessageTokens + s.summaryCost
			}
		}
	}
	for i, m := range s.msgs[from:] {
		images := c.images(m.images)
		if n, ok := c.Texts[m.text]; ok {
			tokens += n + perMessageTokens + images.tokens()
			continue
		}
		// counted puts block's count in the place of its estimate, which cost holds.
		cost := m.cost + images.tokens() - ImageTokens*len(m.images)
		counted := func(block string) {
			if n, ok := c.Texts[block]; ok && block != "" {
				cost += n - EstimateTokens(block)
			}
		}
		counted(m.files)
		if from+i == len(s.msgs)-1 {
			// The search block is in cost, the others were added to the plan after it.
			counted(s.search)
			cost += c.text(s.passages).tokens() + c.text(s.project).tokens() + c.text(s.recall).tokens()
		}
		tokens += cost
	}
	return tokens
}

// prompt is the messages the plan's numbers stand for, the system one first.
func prompt(system string, sent []sentMsg) []provider.Message {
	msgs := make([]provider.Message, 0, len(sent)+1)
	msgs = append(msgs, provider.TextMessage("system", system))
	for _, s := range sent {
		msgs = append(msgs, s.message())
	}
	return msgs
}
