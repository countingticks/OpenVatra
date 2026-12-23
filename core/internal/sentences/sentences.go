// Package sentences cuts an answer's Markdown into sentences. It uses the standard library only.
package sentences

import (
	"strings"
	"unicode"
	"unicode/utf8"
)

// Sentence is one sentence of the prose of a Markdown text.
type Sentence struct {
	From, To int    // its bytes in the Markdown, without the white space around it
	Block    int    // the paragraph or list item it is in, counted from 0
	Text     string // what the reader sees: without Markdown's signs, white space runs as one space
	Places   []int  // for each byte of Text, its byte in the Markdown
}

// Cut is the sentences of markdown's paragraphs, list items and quotes, in order.
func Cut(markdown string) []Sentence {
	var out []Sentence
	block := 0
	for _, lines := range blocks(markdown) {
		found := newProse(markdown, lines).sentences(block)
		if len(found) > 0 {
			block++
		}
		out = append(out, found...)
	}
	return out
}

// maxNesting bounds the list markers read on one line and the brackets inside a link's address, so neither can make
// the time grow faster than the text.
const maxNesting = 32

// span is a range of bytes.
type span struct{ from, to int }

// parser finds the blocks of prose, line by line.
type parser struct {
	md    string
	lines []span
	out   [][]span

	open  []span // the lines of the block being read, without what stands around their text
	item  bool   // the block being read is a list item
	depth int    // the quotes the block being read is in
	list  int    // the quotes around the list being read, -1 outside one

	skipping  bool // in a table or a footnote, up to the next blank line
	skipDepth int

	noFormula map[string]int // by closing sign: no line before this one holds it
}

func blocks(md string) [][]span {
	p := &parser{md: md, list: -1, noFormula: map[string]int{}}
	for from := 0; from <= len(md); {
		to := len(md)
		if n := strings.IndexByte(md[from:], '\n'); n >= 0 {
			to = from + n
		}
		p.lines = append(p.lines, span{from, to})
		from = to + 1
	}
	for i := 0; i < len(p.lines); i++ {
		i = p.line(i)
	}
	p.end()
	return p.out
}

func (p *parser) text(s span) string { return p.md[s.from:s.to] }

func (p *parser) end() {
	if len(p.open) > 0 {
		p.out = append(p.out, p.open)
	}
	p.open, p.item = nil, false
}

// line reads line i and returns the last line it used.
func (p *parser) line(i int) int {
	rest, depth := p.unquote(p.lines[i], len(p.lines[i].text(p.md)))
	if blank(p.text(rest)) {
		p.end()
		p.skipping = false
		return i
	}
	if p.skipping {
		if depth >= p.skipDepth && !startsBlock(strings.TrimSpace(p.text(rest))) {
			return i
		}
		p.skipping = false
	}
	if len(p.open) > 0 && depth > p.depth {
		p.end()
	}
	if p.list >= 0 {
		indent := width(p.text(rest))
		if depth > p.list {
			indent = width(p.text(p.lines[i]))
		}
		if depth < p.list || (len(p.open) == 0 && indent < 2) {
			p.list = -1
		}
	}

	for markers := 0; ; markers++ {
		text := strings.TrimSpace(p.text(rest))
		if sign, n := fence(text); n > 0 {
			p.end()
			return p.skipFence(i, depth, sign, n)
		}
		if p.list < 0 && width(p.text(rest)) >= 4 {
			if len(p.open) > 0 {
				p.add(rest, depth)
			}
			return i // else indented code
		}
		if last, ok := p.formula(i, text); ok {
			p.end()
			return last
		}
		if heading(text) {
			p.end()
			return i
		}
		if markers == 0 && len(p.open) > 0 && depth == p.depth && underline(text) &&
			(!p.item || width(p.text(rest)) >= 2) {
			p.open = nil // the lines above are a heading
			p.end()
			return i
		}
		if rule(text) {
			p.end()
			return i
		}
		if n := p.marker(text); n > 0 && markers < maxNesting {
			p.end()
			p.item, p.list = true, depth
			at := rest.from + strings.Index(p.text(rest), text) + n
			at += taskBox(p.md[at:rest.to])
			inner, more := p.unquote(span{at, rest.to}, rest.to-at)
			rest, depth = inner, depth+more
			if blank(p.text(rest)) {
				return i // its text may follow on the next line
			}
			continue
		}
		if p.table(i, text, depth) || strings.HasPrefix(text, "[^") && reference(text) {
			p.end()
			p.skipping, p.skipDepth = true, depth
			return i
		}
		if len(p.open) == 0 && reference(text) {
			return i
		}
		p.add(rest, depth)
		return i
	}
}

func (s span) text(md string) string { return md[s.from:s.to] }

func (p *parser) add(s span, depth int) {
	if len(p.open) == 0 {
		p.depth = depth
	}
	text := p.text(s)
	s.from += len(text) - len(strings.TrimLeftFunc(text, unicode.IsSpace))
	s.to = s.from + len(strings.TrimSpace(text))
	p.open = append(p.open, s)
}

// unquote drops up to limit quote signs from the start of s and says how many there were.
func (p *parser) unquote(s span, limit int) (rest span, depth int) {
	for depth < limit {
		text := p.text(s)
		inner := strings.TrimLeft(text, " \t")
		if !strings.HasPrefix(inner, ">") || (p.list < 0 && width(text) >= 4) {
			break
		}
		s.from += len(text) - len(inner) + 1
		if s.from < s.to && p.md[s.from] == ' ' {
			s.from++
		}
		depth++
	}
	return s, depth
}

// skipFence returns the last line of the fenced code opened on line i by n signs.
func (p *parser) skipFence(i, depth int, sign byte, n int) int {
	for j := i + 1; j < len(p.lines); j++ {
		rest, d := p.unquote(p.lines[j], depth)
		if d < depth {
			return j - 1 // the quote it is in ended
		}
		text := strings.TrimSpace(p.text(rest))
		if len(text) >= n && strings.Trim(text, string(sign)) == "" {
			return j
		}
	}
	return len(p.lines)
}

// formula says whether text, on line i, starts a display formula alone on its lines, and which is its last line.
// As in the window, a formula ends before the next blank line or it is none.
func (p *parser) formula(i int, text string) (last int, ok bool) {
	var closing string
	switch {
	case strings.HasPrefix(text, "$$"):
		closing = "$$"
	case strings.HasPrefix(text, `\[`):
		closing = `\]`
	default:
		return 0, false
	}
	if i < p.noFormula[closing] {
		return 0, false
	}
	line := text[2:]
	for j := i; ; {
		if at := strings.Index(line, closing); at >= 0 {
			return j, at+2 == len(line)
		}
		j++
		if j == len(p.lines) {
			p.noFormula[closing] = j
			return 0, false
		}
		line = strings.TrimSpace(p.text(p.lines[j]))
		if strings.Trim(line, "> \t") == "" {
			p.noFormula[closing] = j
			return 0, false
		}
	}
}

// marker is the length of the list marker text starts with, with the space after it; 0 when there is none, or when
// it can't interrupt the paragraph being read.
func (p *parser) marker(text string) int {
	n, number := listMarker(text)
	if n > 0 && len(p.open) > 0 && p.list < 0 && (n > len(text) || number != "" && number != "1") {
		return 0
	}
	return min(n, len(text))
}

// table says whether text, on line i, is the first row of a table.
func (p *parser) table(i int, text string, depth int) bool {
	if i+1 == len(p.lines) {
		return false
	}
	next, d := p.unquote(p.lines[i+1], depth)
	row := strings.TrimSpace(p.text(next))
	if d != depth || !strings.ContainsAny(row, "|:") || strings.Trim(row, "|:- \t") != "" {
		return false
	}
	columns := cells(row)
	for _, c := range columns {
		c = strings.TrimSuffix(strings.TrimPrefix(strings.TrimSpace(c), ":"), ":")
		if c == "" || strings.Trim(c, "-") != "" {
			return false
		}
	}
	return len(columns) == len(cells(text))
}

func cells(row string) []string {
	row = strings.ReplaceAll(row, `\|`, "") // an escaped one is text
	return strings.Split(strings.TrimSuffix(strings.TrimPrefix(row, "|"), "|"), "|")
}

func blank(line string) bool { return strings.TrimSpace(line) == "" }

// width is the columns of white space line starts with.
func width(line string) int {
	n := 0
	for i := range len(line) {
		switch line[i] {
		case ' ':
			n++
		case '\t':
			n += 4 - n%4
		default:
			return n
		}
	}
	return n
}

// startsBlock says whether a trimmed line ends the table above it.
func startsBlock(text string) bool {
	_, f := fence(text)
	m, _ := listMarker(text)
	return f > 0 || m > 0 || heading(text) || rule(text)
}

// fence is the sign and the number of signs that open fenced code on a trimmed line.
func fence(text string) (sign byte, n int) {
	if text == "" || text[0] != '`' && text[0] != '~' {
		return 0, 0
	}
	sign = text[0]
	for n < len(text) && text[n] == sign {
		n++
	}
	if n < 3 || sign == '`' && strings.Contains(text[n:], "`") {
		return 0, 0
	}
	return sign, n
}

func heading(text string) bool {
	n := len(text) - len(strings.TrimLeft(text, "#"))
	return n >= 1 && n <= 6 && (n == len(text) || text[n] == ' ' || text[n] == '\t')
}

// underline says whether a trimmed line makes the paragraph above it a heading.
func underline(text string) bool {
	return strings.Trim(text, "=") == "" || strings.Trim(text, "-") == ""
}

func rule(text string) bool {
	n := 0
	for i := range len(text) {
		switch text[i] {
		case ' ', '\t':
		case '-', '*', '_':
			if text[i] != text[0] {
				return false
			}
			n++
		default:
			return false
		}
	}
	return n >= 3
}

// listMarker is the length of a list marker with the space after it, over the text's length when nothing follows it,
// and the marker's number.
func listMarker(text string) (n int, number string) {
	switch {
	case text == "":
		return 0, ""
	case text[0] == '-' || text[0] == '*' || text[0] == '+':
		n = 1
	default:
		for n < len(text) && n < 10 && text[n] >= '0' && text[n] <= '9' {
			n++
		}
		if n == 0 || n == 10 || n == len(text) || text[n] != '.' && text[n] != ')' {
			return 0, ""
		}
		number = text[:n]
		n++
	}
	if n < len(text) && text[n] != ' ' && text[n] != '\t' {
		return 0, ""
	}
	return n + 1, number
}

// taskBox is the length of the task box text starts with, with the white space around it.
func taskBox(text string) int {
	inner := strings.TrimLeft(text, " \t")
	for _, box := range []string{"[ ]", "[x]", "[X]"} {
		if after, ok := strings.CutPrefix(inner, box); ok && (after == "" || after[0] == ' ' || after[0] == '\t') {
			return len(text) - len(after)
		}
	}
	return 0
}

// reference says whether a trimmed line defines a footnote, or a link: `[label]: address "title"`.
func reference(text string) bool {
	if text[0] != '[' {
		return false
	}
	label, rest, ok := strings.Cut(text[1:], "]:")
	if !ok || label == "" || strings.ContainsAny(label, "[]") {
		return false
	}
	if label[0] == '^' {
		return len(label) > 1
	}
	rest = strings.TrimSpace(rest)
	at := strings.IndexFunc(rest, unicode.IsSpace)
	if at < 0 {
		return rest != ""
	}
	title := strings.TrimSpace(rest[at:])
	last := title[len(title)-1]
	return len(title) > 1 && (title[0] == '"' && last == '"' || title[0] == '\'' && last == '\'' || title[0] == '(' && last == ')')
}

// prose is the text of a block, its lines joined by "\n".
type prose struct {
	src    string
	at     []int  // where each byte is in the Markdown
	hidden []bool // the reader doesn't see it
	solid  []bool // code, an address or a formula: no sentence ends in it
}

func newProse(md string, lines []span) *prose {
	x := &prose{}
	var b strings.Builder
	for i, l := range lines {
		if i > 0 {
			b.WriteByte('\n')
			x.at = append(x.at, lines[i-1].to)
		}
		b.WriteString(l.text(md))
		for at := l.from; at < l.to; at++ {
			x.at = append(x.at, at)
		}
	}
	x.src = b.String()
	x.hidden = make([]bool, len(x.src))
	x.solid = make([]bool, len(x.src))
	x.read()
	return x
}

func (x *prose) hide(from, to int) { fill(x.hidden[from:to]) }
func (x *prose) join(from, to int) { fill(x.solid[from:to]) }

func fill(marks []bool) {
	for i := range marks {
		marks[i] = true
	}
}

// signs is a run of `*`, `_` or `~` that may open emphasis.
type signs struct{ at, n int }

// read finds the Markdown signs inside the block.
func (x *prose) read() {
	s := x.src
	ticks := backticks(s)
	find := finder{s: s, next: map[string]int{}}
	emphasis := map[byte][]signs{}
	var brackets []int
	for i := 0; i < len(s); {
		switch c := s[i]; c {
		case '\\':
			i = x.escape(i, &find)
		case '`':
			n := runOf(s, i)
			end := ticks.closing(i+n, n)
			if end < 0 {
				i += n
				continue
			}
			x.hide(i, i+n)
			x.hide(end, end+n)
			x.join(i, end+n)
			i = end + n
		case '$':
			n := min(runOf(s, i), 2)
			end := -1
			if n == 2 {
				end = find.double(i + 2)
			} else if i+1 < len(s) && !space(s[i+1]) {
				end = find.single(i + 1)
			}
			if end < 0 || blank(s[i+n:end]) {
				i += n
				continue
			}
			x.join(i, end+n)
			i = end + n
		case '<':
			if end := autolink(s, i); end > 0 {
				x.hide(i, i+1)
				x.hide(end-1, end)
				x.join(i, end)
				i = end
			} else {
				i++
			}
		case '[':
			brackets = append(brackets, i)
			i++
		case ']':
			i = x.closeBracket(i, &brackets)
		case '*', '_', '~':
			n := runOf(s, i)
			emphasis[c] = x.emphasize(i, n, emphasis[c])
			i += n
		default:
			i++
		}
	}
}

// escape reads the `\` at i, which may open a formula, and returns where to go on.
func (x *prose) escape(i int, find *finder) int {
	if i+1 == len(x.src) {
		return i + 1
	}
	next := x.src[i+1]
	if closing := map[byte]string{'(': `\)`, '[': `\]`}[next]; closing != "" {
		if end := find.text(closing, i+2); end >= 0 && !blank(x.src[i+2:end]) {
			x.join(i, end+2)
			return end + 2
		}
	}
	if next == '\n' {
		x.hide(i, i+1) // a hard line break
		return i + 1
	}
	if next < utf8.RuneSelf && (unicode.IsPunct(rune(next)) || unicode.IsSymbol(rune(next))) {
		x.hide(i, i+1)
		return i + 2
	}
	return i + 1
}

// closeBracket reads the `]` at i, which may end the words of a link or an image, and returns where to go on.
func (x *prose) closeBracket(i int, brackets *[]int) int {
	last := len(*brackets) - 1
	if last < 0 {
		return i + 1
	}
	open := (*brackets)[last]
	*brackets = (*brackets)[:last]
	end := address(x.src, i+1)
	if end < 0 {
		return i + 1
	}
	x.hide(open, open+1)
	if open > 0 && x.src[open-1] == '!' && (open == 1 || x.src[open-2] != '\\') {
		x.hide(open-1, open) // an image
	}
	x.hide(i, end)
	x.join(i+1, end)
	return end
}

// emphasize reads the n signs at i against those still open, by CommonMark's rules for what may open and close
// emphasis, and returns the ones open after it.
func (x *prose) emphasize(i, n int, open []signs) []signs {
	c := x.src[i]
	if c == '~' && n > 2 {
		return open
	}
	before, _ := utf8.DecodeLastRuneInString(x.src[:i])
	after, _ := utf8.DecodeRuneInString(x.src[i+n:])
	spaceBefore, spaceAfter := i == 0 || unicode.IsSpace(before), i+n == len(x.src) || unicode.IsSpace(after)
	signBefore, signAfter := !spaceBefore && sign(before), !spaceAfter && sign(after)
	opens := !spaceAfter && (!signAfter || spaceBefore || signBefore)
	closes := !spaceBefore && (!signBefore || spaceAfter || signAfter)
	if c == '_' {
		opens, closes = opens && (!closes || signBefore), closes && (!opens || signAfter)
	}
	for closes && n > 0 && len(open) > 0 {
		last := &open[len(open)-1]
		k := min(last.n, n)
		if c == '~' && last.n != n {
			k = 0
		}
		x.hide(last.at+last.n-k, last.at+last.n)
		x.hide(i, i+k)
		last.n -= k
		i, n = i+k, n-k
		if last.n == 0 || k == 0 {
			open = open[:len(open)-1]
		}
	}
	if opens && n > 0 {
		open = append(open, signs{i, n})
	}
	return open
}

func sign(r rune) bool { return unicode.IsPunct(r) || unicode.IsSymbol(r) }

func space(b byte) bool { return b == ' ' || b == '\t' || b == '\n' || b == '\r' }

// runOf is how often the byte at i is repeated from there.
func runOf(s string, i int) int {
	n := 1
	for i+n < len(s) && s[i+n] == s[i] {
		n++
	}
	return n
}

// tickRuns is where the runs of backticks start, by their length.
type tickRuns map[int][]int

func backticks(s string) tickRuns {
	runs := tickRuns{}
	for i := 0; i < len(s); {
		if s[i] != '`' {
			i++
			continue
		}
		n := runOf(s, i)
		runs[n] = append(runs[n], i)
		i += n
	}
	return runs
}

// closing is the first run of exactly n at or after from, or -1. Asked with rising places only.
func (t tickRuns) closing(from, n int) int {
	for len(t[n]) > 0 && t[n][0] < from {
		t[n] = t[n][1:]
	}
	if len(t[n]) == 0 {
		return -1
	}
	return t[n][0]
}

// finder looks for closing signs. It keeps the last place found, so asking with rising places stays linear.
type finder struct {
	s    string
	next map[string]int
}

func (f *finder) find(key string, from int, search func(from int) int) int {
	if at, ok := f.next[key]; !ok || at < from {
		f.next[key] = search(from)
	}
	if f.next[key] == len(f.s) {
		return -1
	}
	return f.next[key]
}

func (f *finder) text(closing string, from int) int {
	return f.find(closing, from, func(from int) int {
		if at := strings.Index(f.s[from:], closing); at >= 0 {
			return from + at
		}
		return len(f.s)
	})
}

// double is the next `$$` that isn't escaped.
func (f *finder) double(from int) int {
	return f.find("$$", from, func(from int) int {
		for j := from; j < len(f.s); j++ {
			if f.s[j] == '\\' {
				j++
			} else if strings.HasPrefix(f.s[j:], "$$") {
				return j
			}
		}
		return len(f.s)
	})
}

// single is the next `$` that may close a formula, by the window's rule: after no space and before no digit, so
// "between $5 and $10" is text.
func (f *finder) single(from int) int {
	return f.find("$", from, func(from int) int {
		for j := from; j < len(f.s); j++ {
			switch {
			case f.s[j] == '\\':
				j++
			case f.s[j] != '$':
			case j+1 < len(f.s) && f.s[j+1] == '$':
				j++
			case !space(f.s[j-1]) && (j+1 == len(f.s) || f.s[j+1] < '0' || f.s[j+1] > '9'):
				return j
			}
		}
		return len(f.s)
	})
}

// autolink is the end of the `<https://…>` at i, or -1.
func autolink(s string, i int) int {
	for j := i + 1; j < len(s); j++ {
		switch {
		case s[j] == '>':
			if inner := s[i+1 : j]; strings.Contains(inner, "://") || strings.HasPrefix(inner, "mailto:") {
				return j + 1
			}
			return -1
		case s[j] == '<' || space(s[j]):
			return -1
		}
	}
	return -1
}

// address is the end of the `(address "title")` at i, or -1.
func address(s string, i int) int {
	if i >= len(s) || s[i] != '(' {
		return -1
	}
	skip := func() {
		for i < len(s) && space(s[i]) {
			i++
		}
	}
	i++
	skip()
	if i < len(s) && s[i] == '<' {
		for i++; i < len(s) && s[i] != '>'; i++ {
			if s[i] == '<' || s[i] == '\n' {
				return -1
			}
		}
		i++
	} else {
		for depth := 0; i < len(s) && !space(s[i]); i++ {
			if s[i] == '\\' && i+1 < len(s) && !space(s[i+1]) {
				i++
			} else if s[i] == '(' {
				if depth++; depth > maxNesting {
					return -1
				}
			} else if s[i] == ')' {
				if depth == 0 {
					break
				}
				depth--
			}
		}
	}
	skip()
	if i < len(s) && (s[i] == '"' || s[i] == '\'' || s[i] == '(') {
		closing := s[i]
		if closing == '(' {
			closing = ')'
		}
		for i++; i < len(s) && s[i] != closing; i++ {
			if s[i] == '\\' {
				i++
			}
		}
		i++
		skip()
	}
	if i < len(s) && s[i] == ')' {
		return i + 1
	}
	return -1
}

// abbreviations end with a sign that doesn't end a sentence.
var abbreviations = toSet(`
e.g. i.e. etc. vs. cf. approx. no. fig. p. pp. mr. mrs. ms. dr. prof. st.
nr. art. alin. lit. pag. str. ex. cca. dl. dna. ș.a. ş.a.
`)

func toSet(words string) map[string]bool {
	set := map[string]bool{}
	for _, w := range strings.Fields(words) {
		set[w] = true
	}
	return set
}

// longestAbbreviation is over the letters and dots of any abbreviation, its last dot left out.
const longestAbbreviation = 8

func ends(r rune) bool { return r == '.' || r == '!' || r == '?' || r == '…' }

func closes(r rune) bool { return strings.ContainsRune("\"'”’“»›)]}*_~", r) }

func (x *prose) sentences(block int) []Sentence {
	var out []Sentence
	add := func(from, to int) {
		if text, places := x.shown(from, to); text != "" {
			out = append(out, Sentence{From: x.at[from], To: x.at[to-1] + 1, Block: block, Text: text, Places: places})
		}
	}
	start := 0 // the lines come trimmed, so a block starts and ends with a letter or a sign
	number := x.leadingNumber()
	for i := 0; i < len(x.src); {
		r, n := utf8.DecodeRuneInString(x.src[i:])
		if x.solid[i] || x.hidden[i] || !ends(r) {
			i += n
			continue
		}
		signsEnd := i + n
		for signsEnd < len(x.src) && !x.solid[signsEnd] {
			r, n := utf8.DecodeRuneInString(x.src[signsEnd:])
			if !ends(r) {
				break
			}
			signsEnd += n
		}
		end := signsEnd
		for end < len(x.src) {
			r, n := utf8.DecodeRuneInString(x.src[end:])
			if !x.hidden[end] && (x.solid[end] || !closes(r)) {
				break
			}
			end += n
		}
		if end == len(x.src) {
			break
		}
		after, _ := utf8.DecodeRuneInString(x.src[end:])
		single := x.src[i] == '.' && signsEnd == i+1
		if x.solid[end] || !unicode.IsSpace(after) || single && i < number || x.goesOn(start, i, end, single) {
			i = end
			continue
		}
		add(start, end)
		start = x.skipSpace(end)
		i = start
	}
	if start < len(x.src) {
		add(start, len(x.src))
	}
	return out
}

func (x *prose) skipSpace(i int) int {
	for i < len(x.src) {
		r, n := utf8.DecodeRuneInString(x.src[i:])
		if !unicode.IsSpace(r) {
			break
		}
		i += n
	}
	return i
}

// leadingNumber is the end of the number the block starts with, its dots included; 0 when it starts with none.
func (x *prose) leadingNumber() int {
	i := 0
	for i < len(x.src) && x.hidden[i] && !x.solid[i] {
		i++
	}
	if i == len(x.src) || x.src[i] < '0' || x.src[i] > '9' {
		return 0
	}
	for i < len(x.src) && (x.src[i] >= '0' && x.src[i] <= '9' || x.src[i] == '.') {
		i++
	}
	return i
}

// goesOn says whether the sentence from start goes on after its sign at i, which ends with its closing signs at end.
// single: the sign is one dot.
func (x *prose) goesOn(start, i, end int, single bool) bool {
	next := end
	for next < len(x.src) {
		r, n := utf8.DecodeRuneInString(x.src[next:])
		if !unicode.IsSpace(r) && (!x.hidden[next] || x.solid[next]) {
			break
		}
		next += n
	}
	var after rune
	if next < len(x.src) && !x.solid[next] {
		after, _ = utf8.DecodeRuneInString(x.src[next:])
	}
	if unicode.IsLower(after) {
		return true
	}
	if !single {
		return false
	}

	from, letters := i, 0
	var before rune // the one the word stands after
	for from > start {
		r, n := utf8.DecodeLastRuneInString(x.src[start:from])
		if !unicode.IsLetter(r) && r != '.' {
			before = r
			break
		}
		if letters++; letters > longestAbbreviation {
			return false
		}
		from -= n
	}
	word := x.src[from:i]
	if unicode.IsDigit(before) {
		return false // "5 V." is a word, "5V." a unit
	}
	if letters == 1 {
		if r, _ := utf8.DecodeRuneInString(word); unicode.IsUpper(r) {
			return true
		}
	}
	switch word = strings.ToLower(word) + "."; word {
	case "etc.":
		return !unicode.IsUpper(after)
	default:
		return abbreviations[word]
	}
}

// shown is what the reader sees of a stretch, and where each byte of it is in the Markdown.
func (x *prose) shown(from, to int) (string, []int) {
	var b strings.Builder
	var places []int
	gap := -1 // the white space to write before the next letter
	for i := from; i < to; {
		r, n := utf8.DecodeRuneInString(x.src[i:to])
		switch {
		case x.hidden[i]:
		case unicode.IsSpace(r):
			if gap < 0 && b.Len() > 0 {
				gap = i
			}
		default:
			if gap >= 0 {
				b.WriteByte(' ')
				places = append(places, x.at[gap])
				gap = -1
			}
			b.WriteString(x.src[i : i+n])
			places = append(places, x.at[i:i+n]...)
		}
		i += n
	}
	return b.String(), places
}
