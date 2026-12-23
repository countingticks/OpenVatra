package sentences_test

import (
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/sentences"
)

// show is each sentence as "<block> <its Markdown>", with " => <Text>" when the reader sees something else.
func show(markdown string) []string {
	var out []string
	for _, s := range sentences.Cut(markdown) {
		line := fmt.Sprintf("%d %s", s.Block, markdown[s.From:s.To])
		if s.Text != markdown[s.From:s.To] {
			line += " => " + s.Text
		}
		out = append(out, line)
	}
	return out
}

type cutCase struct {
	name, markdown string
	want           []string
}

// after is text that is left out, with a paragraph right after it that is found.
func after(name, left string) cutCase {
	return cutCase{name, "Before it.\n\n" + left + "\nIt is found.", []string{"0 Before it.", "1 It is found."}}
}

// whole is a text that is one sentence.
func whole(name, text string) cutCase { return cutCase{name, text, []string{"0 " + text}} }

var cutCases = []cutCase{
	{"two sentences", "The boiler is old. It leaks!", []string{"0 The boiler is old.", "0 It leaks!"}},
	{"over two lines", "The boiler\n  is old. It\nleaks.\n", []string{
		"0 The boiler\n  is old. => The boiler is old.", "0 It\nleaks. => It leaks.",
	}},
	{"CRLF and spaces around", "  One here.  \r\n\r\n  Two here. \r\n", []string{"0 One here.", "1 Two here."}},
	{"a list with nested items", "Parts:\n- The pump\n  - Its seal. It wears.\n  - Its rotor\n1. The tank\n   is steel", []string{
		"0 Parts:", "1 The pump", "2 Its seal.", "2 It wears.", "3 Its rotor", "4 The tank\n   is steel => The tank is steel",
	}},
	{"an item goes on after a blank line", "- One.\n\n    Two.\n\nThree.", []string{"0 One.", "1 Two.", "2 Three."}},
	{"a task list", "- [ ] Drain it\n- [x] Clean it. Dry it.", []string{"0 Drain it", "1 Clean it.", "1 Dry it."}},
	{"a quote of two lines", "> The pump\n> is loud. It hums.\n\nSo be it.", []string{
		"0 The pump\n> is loud. => The pump is loud.", "0 It hums.", "1 So be it.",
	}},
	{"a list in a quote", "> - One\n> - Two", []string{"0 One", "1 Two"}},

	after("fenced code", "```go\nNot this. Nor this.\n\nNor that.\n```"),
	after("fenced code with tildes, indented", "      ~~~\nNot this.\n```\n      ~~~~"),
	after("fenced code in an item", "- ```\n  Not this.\n  ```"),
	{"fenced code not closed", "Look here:\n```\nNot this.\n\nNor this.", []string{"0 Look here:"}},
	after("indented code", "    Not this.\n\tNor this.\n"),
	after("headings", "# Not this.\n###### Nor this\n#"),
	after("a heading with = under it", "Not this.\nNor this\n==="),
	after("a heading with - under it", "Not this.\n---"),
	{"a rule after an item", "- An item.\n---\nIt is found.", []string{"0 An item.", "1 It is found."}},
	after("a rule", "* * *"),
	after("a table", "| Part | Price |\n|:--|--:|\n| Pump. Seal. | 5 |\nNot this.\n"),
	after("a table without outer lines", "Part | Price\n--- | ---\nPump | 5\n"),
	after("a table and a heading", "| Part |\n|---|\n| Pump |\n## Next"),
	after("a formula with $$", "$$\nx = 1. Y\n$$"),
	after("a formula with $$ on one line", "$$x = 1. Y$$"),
	after("a formula with brackets", "\\[\nx = 1. Y\n\\]"),
	after("a formula with brackets on one line", "\\[ x = 1. Y \\]"),
	after("a link reference", "[pump]: https://example.com/a \"Not this.\""),
	after("a footnote", "[^1]: Not this. Nor this.\n"),

	{"!, ? and …", "Is it? Yes! Well… Fine", []string{"0 Is it?", "0 Yes!", "0 Well…", "0 Fine"}},
	{"signs in a row", "Is it?! Yes... Fine", []string{"0 Is it?!", "0 Yes...", "0 Fine"}},
	{"closing quotes and brackets", "He said \"it leaks.\" (It does.) „Așa e.” Bine.", []string{
		"0 He said \"it leaks.\"", "0 (It does.)", "0 „Așa e.”", "0 Bine.",
	}},
	whole("English abbreviations", "Parts, e.g. Pumps, i.e. The loud ones vs. Others, cf. Fig. 3 and p. 5, pp. 6, approx. 7, No. 8."),
	whole("English titles", "Mr. A met Mrs. Bell, Ms. Cole, Dr. Dane, Prof. Eck and St. John."),
	whole("Romanian abbreviations", "Vezi art. 5 alin. 2 lit. C, pag. 7, str. Lungă nr. 8, ex. Pompa, cca. 9, dl. Pop, Dna. Pop, ș.a. Piese, ş.a. Alte."),
	whole("etc. before a number", "Pumps, etc. 5 in all."),
	{"etc. before a capital letter", "Pumps, etc. They leak.", []string{"0 Pumps, etc.", "0 They leak."}},
	whole("one capital letter", "J. Smith and J. R. Șerban."),
	{"a unit after a number", "It takes 5V. The pump takes 9.", []string{"0 It takes 5V.", "0 The pump takes 9."}},
	{"a number that starts a block", "**12.** The pump leaks. It does.", []string{
		"0 **12.** The pump leaks. => 12. The pump leaks.", "0 It does.",
	}},
	{"a number that ends a sentence", "Built in 1889. Closed later.", []string{"0 Built in 1889.", "0 Closed later."}},
	whole("a lowercase letter", "\"Why?\" he asked. and left… știu."),
	whole("dots inside words", "Take v1.2.3 at 3.5 kW from example.com/a.b and wait... for it."),

	{"bold over two sentences", "**It is old. It leaks.** Yes.", []string{
		"0 **It is old. => It is old.", "0 It leaks.** => It leaks.", "0 Yes.",
	}},
	{"a link", "See [the *manual*](https://e.com/a_(b).c \"It. Is\") now. Then go.", []string{
		"0 See [the *manual*](https://e.com/a_(b).c \"It. Is\") now. => See the manual now.", "0 Then go.",
	}},
	{"a link around a sentence", "[It leaks.](https://e.com) Yes.", []string{
		"0 [It leaks.](https://e.com) => It leaks.", "0 Yes.",
	}},
	{"an image", "The ![old pump](a.png) leaks.", []string{"0 The ![old pump](a.png) leaks. => The old pump leaks."}},
	{"inline code", "Run `a. B` and ``c`. D``. Done.", []string{"0 Run `a. B` and ``c`. D``. => Run a. B and c`. D.", "0 Done."}},
	{"a sentence before code", "Run it. `npm ci` installs.", []string{"0 Run it.", "0 `npm ci` installs. => npm ci installs."}},
	whole("inline formulas", "With $a. B$ and \\(c. D\\) and $$e. F$$ it holds."),
	{"prices", "Pay $5. Then $6. Done.", []string{"0 Pay $5.", "0 Then $6.", "0 Done."}},
	{"signs around words", "It __is__ _old_, ~~new~~ and ***loud***.", []string{
		"0 It __is__ _old_, ~~new~~ and ***loud***. => It is old, new and loud.",
	}},
	whole("signs that are text", "The file_name_x is 2 * 3 * 4 and [open."),
	{"escapes", `It is \*old\* and C:\Tools.`, []string{`0 It is \*old\* and C:\Tools. => It is *old* and C:\Tools.`}},

	{"nothing", "", nil},
	{"only signs and spaces", " \n- \n>\n\t\n---", nil},
}

func TestCut(t *testing.T) {
	for _, c := range cutCases {
		t.Run(c.name, func(t *testing.T) {
			if got := show(c.markdown); !slices.Equal(got, c.want) {
				t.Fatalf("got\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(c.want, "\n"))
			}
		})
	}
}

// wantPlaces checks that each byte of a sentence's text is the Markdown's at its place, or a space for white space.
func wantPlaces(t *testing.T, markdown string, s sentences.Sentence) {
	t.Helper()
	if len(s.Places) != len(s.Text) {
		t.Fatalf("%d places for the %d bytes of %q", len(s.Places), len(s.Text), s.Text)
	}
	before := s.From - 1
	for i, at := range s.Places {
		if at <= before || at >= s.To {
			t.Fatalf("byte %d of %q is at %d, after %d in [%d:%d]", i, s.Text, at, before, s.From, s.To)
		}
		before = at
		r, _ := utf8.DecodeRuneInString(markdown[at:])
		if markdown[at] != s.Text[i] && (s.Text[i] != ' ' || !unicode.IsSpace(r)) {
			t.Fatalf("byte %d of %q is %q in the text and %q in the Markdown", i, s.Text, s.Text[i], markdown[at])
		}
	}
}

func TestCutPlaces(t *testing.T) {
	cases := append(slices.Clone(cutCases), cutCase{name: "signs, a link, code, an emoji and a no-break space",
		markdown: "Ea.  \r\n> **Pompa** [nouă 😀](https://a.ro/x_y) e\n> \\*bună\\*,\u00a0 zice `npm  ci`."})
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			for _, s := range sentences.Cut(c.markdown) {
				wantPlaces(t, c.markdown, s)
			}
		})
	}
}

// Each text repeats what makes a scan look ahead. Linear, 400 kB takes milliseconds; quadratic, minutes.
func TestCutIsLinear(t *testing.T) {
	for _, piece := range []string{
		"[a](", "[a](b", "[a](<b", "[a](b \"c", "[", "`", "``a`", "$a ", "$$a ", "\\(a ", "\\[a\n", "$$a\n", "*a ", "**a*",
		"_a", "- ", "> ", "a. ", "a.", "\"", "| a\n", "| a\n|-\n", "<a", "```\n", "[^1]: a\n", "1. ", "\\",
	} {
		t.Run(piece, func(t *testing.T) {
			text := strings.Repeat(piece, 400_000/len(piece))
			start := time.Now()
			sentences.Cut(text)
			if took := time.Since(start); took > 2*time.Second {
				t.Fatalf("%d bytes took %s", len(text), took)
			}
		})
	}
}

func FuzzCut(f *testing.F) {
	for _, c := range cutCases {
		f.Add(c.markdown)
	}
	f.Fuzz(func(t *testing.T, markdown string) {
		end, block := 0, 0
		for _, s := range sentences.Cut(markdown) {
			if s.From < end || s.To <= s.From || s.To > len(markdown) {
				t.Fatalf("[%d:%d] after %d in %d bytes", s.From, s.To, end, len(markdown))
			}
			if s.Block < block || s.Block > block+1 || s.Text == "" {
				t.Fatalf("block %d after %d, text %q", s.Block, block, s.Text)
			}
			if utf8.ValidString(markdown) && !utf8.ValidString(markdown[s.From:s.To]) {
				t.Fatalf("[%d:%d] cuts a letter", s.From, s.To)
			}
			wantPlaces(t, markdown, s)
			end, block = s.To, s.Block
		}
	})
}
