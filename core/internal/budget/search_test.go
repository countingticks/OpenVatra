package budget

import (
	"slices"
	"strconv"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/rag"
)

func TestSearchBlock(t *testing.T) {
	long := strings.Repeat("lorem ipsum dolor ", 50)
	sources := []WebSource{
		{N: 1, Title: "A", URL: "https://a.example/", Snippet: "snippet a", Text: "page a"},
		{N: 2, Title: "B", URL: "https://b.example/", Snippet: "snippet b", Text: "page b"},
		{N: 3, Title: "C", URL: "https://c.example/", Snippet: "snippet c"},
	}

	t.Run("two fetched and one snippet-only source fit as written", func(t *testing.T) {
		want := "Web results for this message (don't cite them inline or list them):\n" +
			"[1] A — https://a.example/\npage a\n\n" +
			"[2] B — https://b.example/\npage b\n\n" +
			"[3] C — https://c.example/\nsnippet c"
		got := SearchBlock(sources, "", 1000)
		if got.Block != want {
			t.Errorf("block =\n%s\nwant\n%s", got.Block, want)
		}
		if pages := []GivenPage{{N: 1, Text: "page a"}, {N: 2, Text: "page b"}}; !slices.Equal(got.Pages, pages) {
			t.Errorf("pages = %+v, want %+v", got.Pages, pages)
		}
	})
	t.Run("a small budget cuts the page texts evenly and keeps every snippet", func(t *testing.T) {
		big := []WebSource{sources[0], sources[1], sources[2]}
		big[0].Text, big[1].Text = long, long
		base := SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: "snippet a"},
			{N: 2, Title: "B", URL: "https://b.example/", Snippet: "snippet b"}, sources[2]}, "", 1000).Block
		room := charTokens(base) + 20 // 10 tokens, 35 runes, per page
		got := SearchBlock(big, "", room)
		if charTokens(got.Block) > room {
			t.Errorf("block costs %d, over %d", charTokens(got.Block), room)
		}
		bodies := strings.Split(got.Block, "\n\n")
		if len(bodies) != 3 {
			t.Fatalf("block = %q", got.Block)
		}
		if len(got.Pages) != 2 {
			t.Fatalf("pages = %+v, want the two cut ones", got.Pages)
		}
		for i, b := range bodies[:2] {
			body := b[strings.LastIndex(b, "\n")+1:]
			if !strings.HasSuffix(body, " …") || utf8.RuneCountInString(body) > 35 || !strings.HasPrefix(body, "lorem ipsum") {
				t.Errorf("page %d = %q, want cut to 35 runes with ' …'", i+1, body)
			}
			if strings.HasSuffix(strings.TrimSuffix(body, " …"), " ") {
				t.Errorf("page %d = %q cut mid-space", i+1, body)
			}
			if want := (GivenPage{N: i + 1, Text: strings.TrimSuffix(body, " …")}); got.Pages[i] != want {
				t.Errorf("given page = %+v, want %+v", got.Pages[i], want)
			}
		}
		if !strings.HasSuffix(bodies[2], "\nsnippet c") {
			t.Errorf("source 3 = %q, want its snippet", bodies[2])
		}
	})
	t.Run("a page whose share is shorter than its snippet shows the snippet", func(t *testing.T) {
		one := []WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: strings.Repeat("s", 40), Text: long}}
		room := EstimateTokens(SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: one[0].Snippet}}, "", 1000).Block) + 2
		got := SearchBlock(one, "", room)
		if !strings.HasSuffix(got.Block, "\n"+one[0].Snippet) {
			t.Errorf("block = %q, want the snippet", got.Block)
		}
		if got.Pages != nil {
			t.Errorf("pages = %+v, want none", got.Pages)
		}
	})
	t.Run("a page cut to nothing is not a given page", func(t *testing.T) {
		one := []WebSource{{N: 1, Title: "A", URL: "https://a.example/", Text: long}}
		base := SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/"}}, "", 1000).Block
		if got := SearchBlock(one, "", charTokens(base)); got.Block == "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want a block and no pages", got)
		}
	})
	t.Run("a tiny budget drops sources from the end", func(t *testing.T) {
		first := "Web results for this message (don't cite them inline or list them):\n[1] A — https://a.example/\nsnippet a"
		if got := SearchBlock(sources, "", EstimateTokens(first)); got.Block != first || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want only the first source's snippet", got)
		}
		if got := SearchBlock(sources, "", 3); got.Block != "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want none", got)
		}
	})
	t.Run("no sources write nothing", func(t *testing.T) {
		if got := SearchBlock(nil, "", 1000); got.Block != "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v", got)
		}
	})
}

func TestSearchBlockPaged(t *testing.T) {
	filler := strings.TrimSpace(strings.Repeat("lorem ipsum dolor ", 33))
	// pagedText has 40 pages of filler; words replaces the text of a page.
	pagedText := func(words map[int]string) string {
		var lines []string
		for n := 1; n <= 40; n++ {
			body := filler
			if w, ok := words[n]; ok {
				body = w + " " + filler
			}
			lines = append(lines, "--- Page "+strconv.Itoa(n)+" ---", body)
		}
		return strings.Join(lines, "\n")
	}
	seventh, thirtieth := "page seven zebra quantum "+filler, "zebra quantum zebra quantum "+filler
	long := pagedText(map[int]string{7: "page seven zebra quantum", 30: "zebra quantum zebra quantum"})
	source := func(text string) []WebSource {
		return []WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: "snippet a", Text: text, Paged: true}}
	}
	head := searchHeader + "\n[1] A — https://a.example/\nsnippet a"

	t.Run("a long one is given by the passages that match, in the order of the file", func(t *testing.T) {
		got := SearchBlock(source(long), "zebra quantum", 1000)
		want := head + "\n--- Page 7 ---\n" + seventh + "\n …\n--- Page 30 ---\n" + thirtieth
		if got.Block != want {
			t.Errorf("block =\n%s\nwant\n%s", got.Block, want)
		}
		if strings.Contains(got.Block, "--- Page 1 ---") || charTokens(got.Block) > 1000 {
			t.Errorf("block costs %d:\n%s", charTokens(got.Block), got.Block)
		}
		text := "--- Page 7 ---\n" + seventh + "\n--- Page 30 ---\n" + thirtieth
		if want := []GivenPage{{N: 1, Text: text, Paged: true}}; !slices.Equal(got.Pages, want) {
			t.Fatalf("pages = %+v, want %+v", got.Pages, want)
		}
		var found []int
		for _, p := range rag.Rank([]rag.Doc{{Text: got.Pages[0].Text}}, "zebra quantum") {
			if p.Match {
				found = append(found, p.Page)
			}
		}
		slices.Sort(found)
		if !slices.Equal(found, []int{7, 30}) {
			t.Errorf("pages of the passages = %v", found)
		}
	})
	t.Run("two neighbouring passages on one page have one page line and no mark", func(t *testing.T) {
		first := "zebra quantum one " + strings.TrimSpace(strings.Repeat("lorem ipsum dolor ", 50))
		second := "zebra quantum two " + strings.TrimSpace(strings.Repeat("lorem ipsum dolor ", 50))
		text := pagedText(map[int]string{})
		text = strings.Replace(text, "--- Page 2 ---\n"+filler, "--- Page 2 ---\n"+first+"\n"+second, 1)
		got := SearchBlock(source(text), "zebra quantum", 1000)
		body := "--- Page 2 ---\n" + first + "\n" + second
		if got.Block != head+"\n"+body {
			t.Errorf("block =\n%s", got.Block)
		}
		if want := []GivenPage{{N: 1, Text: body, Paged: true}}; !slices.Equal(got.Pages, want) {
			t.Errorf("pages = %+v", got.Pages)
		}
	})
	t.Run("one that fits is written whole", func(t *testing.T) {
		text := "--- Page 1 ---\nshort text"
		got := SearchBlock(source(text), "zebra", 1000)
		if got.Block != searchHeader+"\n[1] A — https://a.example/\n"+text {
			t.Errorf("block =\n%s", got.Block)
		}
		if want := []GivenPage{{N: 1, Text: text, Paged: true}}; !slices.Equal(got.Pages, want) {
			t.Errorf("pages = %+v", got.Pages)
		}
	})
	t.Run("without a match only the snippet is given", func(t *testing.T) {
		for _, query := range []string{"walrus", ""} {
			if got := SearchBlock(source(long), query, 1000); got.Block != head || got.Pages != nil {
				t.Errorf("%q: %+v", query, got)
			}
		}
	})
	t.Run("the same text without Paged is cut from the start", func(t *testing.T) {
		sources := source(long)
		sources[0].Paged = false
		got := SearchBlock(sources, "zebra quantum", 1000)
		if !strings.HasPrefix(got.Block, searchHeader+"\n[1] A — https://a.example/\n--- Page 1 ---\nlorem ipsum") ||
			!strings.HasSuffix(got.Block, pageCutMark) || strings.Contains(got.Block, "zebra") {
			t.Errorf("block =\n%s", got.Block)
		}
		if len(got.Pages) != 1 || got.Pages[0].Paged || !strings.HasPrefix(long, got.Pages[0].Text) {
			t.Errorf("pages = %+v", got.Pages)
		}
	})
}
