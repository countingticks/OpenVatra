package budget

import (
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// WebSource is one numbered source as the block writes it; Text "" = only the snippet.
type WebSource struct {
	N                         int
	Title, URL, Snippet, Text string
}

// SearchText is the web results as the prompt holds them.
type SearchText struct {
	Block string      // "" = none
	Pages []GivenPage // the pages whose own text is in Block, in its order
}

// GivenPage is the part of a page's text that the block holds, without the mark of a cut.
type GivenPage struct {
	N    int // WebSource.N
	Text string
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
// fit; the tokens left are split evenly across the sources with page text, each cut to its share.
func SearchBlock(sources []WebSource, maxTokens int) SearchText {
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
			if s.Text == "" || limit < utf8.RuneCountInString(s.Snippet) {
				continue
			}
			text, cut := cutText(s.Text, limit)
			bodies[i] = text
			if cut {
				bodies[i] += pageCutMark
			}
			if strings.TrimSpace(text) != "" {
				pages = append(pages, GivenPage{N: s.N, Text: text})
			}
		}
		return SearchText{Block: writeSearchBlock(kept, bodies), Pages: pages}
	}
	return SearchText{}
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
