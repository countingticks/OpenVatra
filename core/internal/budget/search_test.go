package budget

import (
	"slices"
	"strings"
	"testing"
	"unicode/utf8"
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
		got := SearchBlock(sources, 1000)
		if got.Block != want {
			t.Errorf("block =\n%s\nwant\n%s", got.Block, want)
		}
		if pages := []GivenPage{{1, "page a"}, {2, "page b"}}; !slices.Equal(got.Pages, pages) {
			t.Errorf("pages = %+v, want %+v", got.Pages, pages)
		}
	})
	t.Run("a small budget cuts the page texts evenly and keeps every snippet", func(t *testing.T) {
		big := []WebSource{sources[0], sources[1], sources[2]}
		big[0].Text, big[1].Text = long, long
		base := SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: "snippet a"},
			{N: 2, Title: "B", URL: "https://b.example/", Snippet: "snippet b"}, sources[2]}, 1000).Block
		room := charTokens(base) + 20 // 10 tokens, 35 runes, per page
		got := SearchBlock(big, room)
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
			if want := (GivenPage{i + 1, strings.TrimSuffix(body, " …")}); got.Pages[i] != want {
				t.Errorf("given page = %+v, want %+v", got.Pages[i], want)
			}
		}
		if !strings.HasSuffix(bodies[2], "\nsnippet c") {
			t.Errorf("source 3 = %q, want its snippet", bodies[2])
		}
	})
	t.Run("a page whose share is shorter than its snippet shows the snippet", func(t *testing.T) {
		one := []WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: strings.Repeat("s", 40), Text: long}}
		room := EstimateTokens(SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/", Snippet: one[0].Snippet}}, 1000).Block) + 2
		got := SearchBlock(one, room)
		if !strings.HasSuffix(got.Block, "\n"+one[0].Snippet) {
			t.Errorf("block = %q, want the snippet", got.Block)
		}
		if got.Pages != nil {
			t.Errorf("pages = %+v, want none", got.Pages)
		}
	})
	t.Run("a page cut to nothing is not a given page", func(t *testing.T) {
		one := []WebSource{{N: 1, Title: "A", URL: "https://a.example/", Text: long}}
		base := SearchBlock([]WebSource{{N: 1, Title: "A", URL: "https://a.example/"}}, 1000).Block
		if got := SearchBlock(one, charTokens(base)); got.Block == "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want a block and no pages", got)
		}
	})
	t.Run("a tiny budget drops sources from the end", func(t *testing.T) {
		first := "Web results for this message (don't cite them inline or list them):\n[1] A — https://a.example/\nsnippet a"
		if got := SearchBlock(sources, EstimateTokens(first)); got.Block != first || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want only the first source's snippet", got)
		}
		if got := SearchBlock(sources, 3); got.Block != "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v, want none", got)
		}
	})
	t.Run("no sources write nothing", func(t *testing.T) {
		if got := SearchBlock(nil, 1000); got.Block != "" || got.Pages != nil {
			t.Errorf("SearchBlock = %+v", got)
		}
	})
}
