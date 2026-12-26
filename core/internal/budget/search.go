package budget

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/rag"
)

// WebSource is one numbered source as the block writes it; Text "" = only the snippet.
type WebSource struct {
	N                         int
	Title, URL, Snippet, Text string
	Paged                     bool // Text has "--- Page N ---" lines: when it is too long, its passages that match are given, not its start
}

// SearchText is the web results as the prompt holds them.
type SearchText struct {
	Block string      // "" = none
	Pages []GivenPage // the pages whose own text is in Block, in its order
}

// GivenPage is the part of a page's text that the block holds, without the mark of a cut.
type GivenPage struct {
	N     int // WebSource.N
	Text  string
	Paged bool // Text has "--- Page N ---" lines
}

const (
	searchHeader = "Web results for this message (don't cite them inline or list them):"
	pageCutMark  = " …"
	// charsPerToken is what web pages are cut by (see charTokens).
	charsPerToken = 3.5
)

// charTokens estimates a text by its length alone. The search block is sized with it, not with EstimateTokens: a
// page's share is cut as a number of characters, and counting digits there would lose the facts the page holds.
func charTokens(s string) int {
	return int(float64(utf8.RuneCountInString(s))/charsPerToken + 0.999999)
}

// SearchBlock writes the web results for the input being answered within maxTokens (estimated); no Block for none.
// The header and every source's line and snippet come first, dropping sources from the end when even those don't
// fit; the tokens left are split evenly across the sources with page text, each cut to its share. A Paged text over
// its share keeps the snippet and gets the passages that match query instead of being cut.
func SearchBlock(sources []WebSource, query string, maxTokens int) SearchText {
	for n := len(sources); n > 0; n-- {
		kept := sources[:n]
		base := writeSearchBlock(kept, nil)
		if charTokens(base) > maxTokens {
			continue
		}
		withText := 0
		for _, s := range kept {
			if s.Text != "" {
				withText++
			}
		}
		if withText == 0 {
			return SearchText{Block: base}
		}
		limit := int(float64((maxTokens-charTokens(base))/withText) * charsPerToken)
		bodies := make([]string, n)
		var pages []GivenPage
		for i, s := range kept {
			bodies[i] = s.Snippet
			if s.Text == "" {
				continue
			}
			if s.Paged && utf8.RuneCountInString(s.Text) > limit {
				text, marked := matchingPassages(s.Text, query, limit)
				if text != "" {
					if s.Snippet != "" {
						marked = s.Snippet + "\n" + marked
					}
					bodies[i] = marked
					pages = append(pages, GivenPage{N: s.N, Text: text, Paged: true})
				}
				continue
			}
			if limit < utf8.RuneCountInString(s.Snippet) {
				continue
			}
			text, cut := cutText(s.Text, limit)
			bodies[i] = text
			if cut {
				bodies[i] += pageCutMark
			}
			if strings.TrimSpace(text) != "" {
				pages = append(pages, GivenPage{N: s.N, Text: text, Paged: s.Paged})
			}
		}
		return SearchText{Block: writeSearchBlock(kept, bodies), Pages: pages}
	}
	return SearchText{}
}

// matchingPassages is the passages of a paged text that match query, best first, as long as they fit in limit
// runes, in the order of the text, each with its page line. marked has a line with the mark of a cut between two
// that don't follow each other. Both are "" when none is taken. It goes by keywords (BM25): the embedding model
// would take far longer on a file of a thousand passages.
func matchingPassages(text, query string, limit int) (plain, marked string) {
	gap := strings.TrimSpace(pageCutMark)
	var taken []rag.Passage
	used := 0
	for _, p := range rag.Rank([]rag.Doc{{Text: text}}, query) {
		if !p.Match {
			continue
		}
		p.Text = dropTrailingPageLines(p.Text)
		// the worst case, with its line breaks: the gap's mark and the page line may both be needed
		cost := utf8.RuneCountInString(p.Text) + 1 + utf8.RuneCountInString(pageCutMark) + 1
		if first, _, _ := strings.Cut(p.Text, "\n"); first != pageLineOf(p.Page) {
			cost += utf8.RuneCountInString(pageLineOf(p.Page)) + 1
		}
		if used+cost <= limit {
			taken, used = append(taken, p), used+cost
		}
	}
	slices.SortFunc(taken, func(a, b rag.Passage) int { return cmp.Compare(a.Ord, b.Ord) })
	var lines, withMarks []string
	for i, p := range taken {
		if i > 0 && taken[i-1].Ord+1 != p.Ord {
			withMarks = append(withMarks, " "+gap)
		}
		add := []string{p.Text}
		first, _, _ := strings.Cut(p.Text, "\n")
		if first != pageLineOf(p.Page) && (i == 0 || taken[i-1].Page != p.Page) {
			add = []string{pageLineOf(p.Page), p.Text}
		}
		lines, withMarks = append(lines, add...), append(withMarks, add...)
	}
	return strings.Join(lines, "\n"), strings.Join(withMarks, "\n")
}

func pageLineOf(page int) string { return "--- Page " + strconv.Itoa(page) + " ---" }

// dropTrailingPageLines leaves out the lines that name a page whose text is in the next passage.
func dropTrailingPageLines(s string) string {
	for {
		i := strings.LastIndexByte(s, '\n')
		if i < 0 || !strings.HasPrefix(s[i+1:], "--- Page ") || !strings.HasSuffix(s, " ---") {
			return s
		}
		s = s[:i]
	}
}

// writeSearchBlock writes the header, then each source's line and its body (bodies[i], or its snippet when bodies
// is nil), the sources separated by a blank line.
func writeSearchBlock(sources []WebSource, bodies []string) string {
	blocks := make([]string, len(sources))
	for i, s := range sources {
		body := s.Snippet
		if bodies != nil {
			body = bodies[i]
		}
		blocks[i] = "[" + strconv.Itoa(s.N) + "] " + s.Title + " — " + s.URL
		if body != "" {
			blocks[i] += "\n" + body
		}
	}
	return searchHeader + "\n" + strings.Join(blocks, "\n\n")
}

// cutText is text when it has at most limit runes; else it is cut at the last whitespace that leaves room for
// pageCutMark within the limit, and cut is true.
func cutText(text string, limit int) (kept string, cut bool) {
	runes := []rune(text)
	if len(runes) <= limit {
		return text, false
	}
	end := max(limit-utf8.RuneCountInString(pageCutMark), 0)
	for i := end; i > 0; i-- {
		if unicode.IsSpace(runes[i]) {
			end = i
			break
		}
	}
	return strings.TrimRightFunc(string(runes[:end]), unicode.IsSpace), true
}
