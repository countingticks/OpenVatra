package passages_test

import (
	"fmt"
	"math/rand"
	"slices"
	"strings"
	"testing"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/passages"
)

// words returns n runes of "lorem " repeated, trimmed.
func words(n int) string {
	return strings.TrimSpace(string([]rune(strings.Repeat("lorem ", n/6+1))[:n]))
}

func texts(ps []passages.Passage) string {
	parts := make([]string, len(ps))
	for i, p := range ps {
		parts[i] = p.Text
	}
	return strings.Join(parts, "\n")
}

func runes(s string) int { return utf8.RuneCountInString(s) }

func TestSplitBlank(t *testing.T) {
	for _, in := range []string{"", "  \n\t\n  "} {
		if got := passages.Split(in); got != nil {
			t.Errorf("Split(%q) = %v, want nil", in, got)
		}
	}
}

func TestSplitShortTextIsOnePassage(t *testing.T) {
	got := passages.Split("hello\nworld")
	if len(got) != 1 || got[0].Heading != "" || got[0].Index != 0 || got[0].Text != "hello\nworld" {
		t.Errorf("got %+v", got)
	}
}

func TestSplitHeadingTrail(t *testing.T) {
	text := strings.Join([]string{
		"# A", words(500), "## B", words(500), "### C", words(500), "## D", words(500),
	}, "\n")
	got := passages.Split(text)
	want := []struct{ heading, start string }{
		{"# A", "# A"},
		{"# A › ## B", "## B"},
		{"# A › ## B › ### C", "### C"},
		{"# A › ## D", "## D"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d passages, want %d", len(got), len(want))
	}
	for i, w := range want {
		if got[i].Heading != w.heading || !strings.HasPrefix(got[i].Text, w.start+"\n") || got[i].Index != i {
			t.Errorf("passage %d = {%d %q %.12q}, want heading %q starting %q", i, got[i].Index, got[i].Heading, got[i].Text, w.heading, w.start)
		}
	}
}

func TestSplitFillsToTargetAndJoinsShortTail(t *testing.T) {
	lines := []string{"# H"}
	for i := 1; i <= 10; i++ {
		lines = append(lines, strings.Repeat(string(rune('a'+i-1)), 300))
	}
	input := strings.Join(lines, "\n")
	got := passages.Split(input)
	if len(got) != 3 {
		t.Fatalf("got %d passages, want 3", len(got))
	}
	for i, wantLines := range []int{4, 3, 4} {
		if n := strings.Count(got[i].Text, "\n") + 1; n != wantLines {
			t.Errorf("passage %d has %d lines, want %d", i, n, wantLines)
		}
		if got[i].Heading != "# H" {
			t.Errorf("passage %d heading %q", i, got[i].Heading)
		}
	}
	if texts(got) != input {
		t.Error("joined passages differ from the input")
	}
}

func TestSplitLongLine(t *testing.T) {
	sentence := strings.Repeat("a", 58) + ". "
	t.Run("sentence ends", func(t *testing.T) {
		input := strings.TrimSpace(strings.Repeat(sentence, 50))
		got := passages.Split(input)
		if len(got) < 2 {
			t.Fatalf("got %d passages", len(got))
		}
		for _, p := range got[:len(got)-1] {
			if !strings.HasSuffix(p.Text, ".") {
				t.Errorf("passage ends with %q", p.Text[len(p.Text)-5:])
			}
		}
		if strings.ReplaceAll(texts(got), "\n", " ") != input {
			t.Error("joined passages differ from the input")
		}
	})
	t.Run("whitespace", func(t *testing.T) {
		input := strings.TrimSpace(strings.Repeat("lorem ipsum ", 250))
		got := passages.Split(input)
		if len(got) < 2 {
			t.Fatalf("got %d passages", len(got))
		}
		for _, p := range got {
			if !strings.HasPrefix(p.Text, "lorem") && !strings.HasPrefix(p.Text, "ipsum") ||
				!strings.HasSuffix(p.Text, "lorem") && !strings.HasSuffix(p.Text, "ipsum") {
				t.Errorf("passage is not whole words: %.10q … %q", p.Text, p.Text[len(p.Text)-8:])
			}
		}
	})
	t.Run("no spaces", func(t *testing.T) {
		got := passages.Split(strings.Repeat("x", 3000))
		if len(got) != 2 || runes(got[0].Text) != 1400 || runes(got[1].Text) != 1601 {
			t.Errorf("got %d passages", len(got))
			for _, p := range got {
				t.Logf("%d runes", runes(p.Text))
			}
		}
	})
}

func TestSplitJoinsShortPassages(t *testing.T) {
	t.Run("short then long under one heading", func(t *testing.T) {
		// the 1,200-rune line cannot share a passage with the 100-rune one (1,301 > target)
		got := passages.Split(words(100) + "\n" + words(1200))
		if len(got) != 1 || !strings.HasPrefix(got[0].Text, "lorem") || runes(got[0].Text) < 1290 {
			t.Fatalf("got %d passages", len(got))
		}
	})
	t.Run("last short passage joins the one before", func(t *testing.T) {
		got := passages.Split(strings.Join([]string{"# H", words(900), words(100)}, "\n"))
		if len(got) != 1 {
			t.Fatalf("got %d passages, want 1", len(got))
		}
	})
	t.Run("never across headings", func(t *testing.T) {
		got := passages.Split("## Price\n$5\n## Notes\n" + words(600))
		if len(got) != 2 || got[0].Text != "## Price\n$5" {
			t.Errorf("got %+v", got)
		}
	})
}

func TestSplitKeepsListItemsAndTabRows(t *testing.T) {
	got := passages.Split("- a\nx\ty")
	if len(got) != 1 || got[0].Text != "- a\nx\ty" {
		t.Errorf("got %+v", got)
	}
}

// refSplit is Split as it was before cut and join became linear, with refCut and refJoin as they were.
func refSplit(text string) []passages.Passage {
	type entry struct {
		level int
		line  string
	}
	var out []passages.Passage
	var trail []entry
	var lines []string
	size, heading := 0, ""
	flush := func() {
		if len(lines) > 0 {
			out = append(out, passages.Passage{Heading: heading, Text: strings.Join(lines, "\n")})
		}
		lines, size = nil, 0
	}
	for _, line := range strings.Split(text, "\n") {
		if line = strings.TrimSpace(line); line == "" {
			continue
		}
		level := len(line) - len(strings.TrimLeft(line, "#"))
		if level > 6 || level == len(line) || line[level] != ' ' {
			level = 0
		}
		for i, piece := range refCut(line) {
			n := runes(piece)
			if level > 0 && i == 0 {
				flush()
				for len(trail) > 0 && trail[len(trail)-1].level >= level {
					trail = trail[:len(trail)-1]
				}
				trail = append(trail, entry{level, piece})
				names := make([]string, len(trail))
				for j, e := range trail {
					names[j] = e.line
				}
				heading = strings.Join(names, " › ")
			} else if len(lines) > 0 && size+1+n > 1000 {
				flush()
			}
			if len(lines) > 0 {
				size++
			}
			lines = append(lines, piece)
			size += n
		}
	}
	flush()
	out = refJoin(out)
	for i := range out {
		out[i].Index = i
	}
	return out
}

func refCut(line string) []string {
	const maxLen = 1400
	cutAt := func(r []rune) int {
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
		r = []rune(strings.TrimSpace(string(r[at:])))
	}
	if len(r) > 0 {
		out = append(out, string(r))
	}
	return out
}

func refJoin(ps []passages.Passage) []passages.Passage {
	for changed := true; changed; {
		changed = false
		for i := range ps {
			if runes(ps[i].Text) >= 350 {
				continue
			}
			switch {
			case i+1 < len(ps) && ps[i+1].Heading == ps[i].Heading:
				ps[i].Text += "\n" + ps[i+1].Text
				ps = append(ps[:i+1], ps[i+2:]...)
			case i > 0 && ps[i-1].Heading == ps[i].Heading:
				ps[i-1].Text += "\n" + ps[i].Text
				ps = append(ps[:i], ps[i+1:]...)
			default:
				continue
			}
			changed = true
			break
		}
	}
	return ps
}

// noSpace is s without white space.
func noSpace(s string) string { return strings.Join(strings.Fields(s), "") }

// checkPlaces checks that every passage covers its own text and that the places are in order.
func checkPlaces(t *testing.T, text string, ps []passages.Passage) {
	t.Helper()
	end := 0
	for i, p := range ps {
		if p.From < end || p.To <= p.From || p.To > len(text) {
			t.Fatalf("passage %d is [%d:%d] after one that ends at %d, in %d bytes", i, p.From, p.To, end, len(text))
		}
		if noSpace(text[p.From:p.To]) != noSpace(p.Text) {
			t.Fatalf("passage %d: [%d:%d] holds another text", i, p.From, p.To)
		}
		end = p.To
	}
}

// randomText is up to 40 lines of random length, some with a heading, sentences, runs of spaces or no spaces.
func randomText(r *rand.Rand) string {
	pieces := []string{"lorem ", "ipsum. ", "ș ", "what?  ", "x", "   ", "\u00a0", "no! ", "7", "."}
	var b strings.Builder
	for range 1 + r.Intn(40) {
		if r.Intn(4) == 0 {
			b.WriteString(strings.Repeat("#", 1+r.Intn(3)) + " H" + string(rune('a'+r.Intn(2))) + "\n")
		}
		if r.Intn(3) == 0 {
			b.WriteString(strings.Repeat("z", r.Intn(3000)))
		}
		for range r.Intn([]int{5, 60, 900}[r.Intn(3)]) {
			b.WriteString(pieces[r.Intn(len(pieces))])
		}
		b.WriteString("\n")
	}
	return b.String()
}

func TestSplitCutsAndJoinsAsBefore(t *testing.T) {
	line := func(piece string) string { return string([]rune(strings.Repeat(piece, 20000/runes(piece)+1))[:20000]) }
	var short, alternating []string
	for i := range 200 {
		short = append(short, fmt.Sprintf("# H%d", i), words(40))
	}
	for i := range 60 {
		// Pairs under one heading, then under different ones; the long text sends the short one after it on its own.
		alternating = append(alternating, "## Same", words(100), "## Same", words(950), words(90),
			fmt.Sprintf("## Other %d", i), words(100))
	}
	cases := map[string]string{
		"one line with sentences":              line(words(70) + ". "),
		"one line without spaces":              line("x"),
		"one line with several spaces at cuts": line(words(200) + "     "),
		"200 headings with a short text":       strings.Join(short, "\n"),
		"equal and different headings in turn": strings.Join(alternating, "\n"),
	}
	r := rand.New(rand.NewSource(232))
	for i := range 300 {
		cases[fmt.Sprintf("random %d", i)] = randomText(r)
	}
	for name, text := range cases {
		t.Run(name, func(t *testing.T) {
			got, want := passages.Split(text), refSplit(text)
			checkPlaces(t, text, got)
			for i := range got {
				got[i].From, got[i].To = 0, 0 // the reference has no places
			}
			if !slices.Equal(got, want) {
				t.Fatalf("got %d passages, want %d, or their text differs", len(got), len(want))
			}
		})
	}
}

func TestSplitPlaces(t *testing.T) {
	long := strings.Repeat("ab cd ef. ", 300) // 3,000 characters
	for name, c := range map[string]struct {
		text string
		want []string // what the places hold
	}{
		"spaces, blank lines and CRLF": {
			"\r\n  \t first \r\n\r\n   \r\n\tlast \r\n \r\n",
			[]string{"first \r\n\r\n   \r\n\tlast"},
		},
		"spaces around headings": {
			"  # A  \n\n one \n  # B \n two  \n",
			[]string{"# A  \n\n one", "# B \n two"},
		},
		"a long line is cut in pieces": {
			" " + long + "\n",
			[]string{long[:1399], long[1400:2799] + " " + long[2800:2999]},
		},
		"two short passages joined": {
			words(100) + " \n\n " + words(1200) + " ",
			[]string{words(100) + " \n\n " + words(1200)},
		},
		"letters of 2, 3 and 4 bytes": {
			" șț€😀 \n " + strings.Repeat("😀€ș", 500) + " ",
			[]string{"șț€😀 \n " + strings.Repeat("😀€ș", 500)},
		},
		"invalid UTF-8": {
			" \xffa\xfe \n # b\xff ",
			[]string{"\xffa\xfe", "# b\xff"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			var got []string
			for _, p := range passages.Split(c.text) {
				got = append(got, c.text[p.From:p.To])
			}
			if !slices.Equal(got, c.want) {
				t.Fatalf("got  %q\nwant %q", got, c.want)
			}
		})
	}

	t.Run("invalid UTF-8 in a line that is cut", func(t *testing.T) {
		text := strings.Repeat("\xff", 1400) + strings.Repeat("ș", 1400)
		got := passages.Split(text)
		if len(got) != 2 || got[0].From != 0 || got[0].To != 1400 || got[1].From != 1400 || got[1].To != len(text) {
			t.Fatalf("got %d passages, or other places", len(got))
		}
	})
}
