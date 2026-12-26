package web

import (
	"bytes"
	"context"
	"math"
	"strings"
	"unicode"
)

const (
	pdfPages     = 500        // as many as the window reads of an attached PDF; the others are left out
	pdfOperators = 20_000_000 // tokens of page content in all; 2.6 million
	pdfOperands  = 64         // before one operator; 6
	pdfForms     = 8          // form XObjects inside each other
	pdfText      = 4_000_000  // bytes of text in all; 1 million

	pdfStates  = 1000 // graphics states saved inside each other; those of deeper ones aren't restored
	pdfLetters = 100  // letters and digits a file has at least; fewer are a scan, or fonts that can't be read
)

// pdfTurns lets two files be read at a time: a search can find six, and each may take a few hundred MB.
var pdfTurns = make(chan struct{}, 2)

// PDFText is the text of the file's pages, in order; a page without any is "". It never panics.
func PDFText(ctx context.Context, file []byte) (pages []string, err error) {
	select {
	case pdfTurns <- struct{}{}:
		defer func() { <-pdfTurns }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	defer func() {
		if recover() != nil {
			pages, err = nil, ErrPDF
		}
	}()
	return readPDF(ctx, file)
}

func readPDF(ctx context.Context, file []byte) ([]string, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	f, err := openPDF(ctx, file)
	if err != nil {
		return nil, err
	}
	pages := f.pages()
	if f.err != nil {
		return nil, f.err
	}
	letters := 0
	for _, p := range pages {
		for _, r := range p {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				letters++
			}
		}
	}
	if letters < pdfLetters {
		return nil, ErrPDF
	}
	return pages, nil
}

// pages walks the page tree with a stack of its own: a file can nest it as deep as it has objects.
func (f *pdfFile) pages() []string {
	type node struct {
		kids      []any
		resources pdfDict
	}
	var pages []string
	p := &pdfPainter{file: f, fonts: map[*pdfEntry]*pdfFont{}, operators: pdfOperators}
	// Lists of kids count too: a page written inside such a list has no number of its own, but can name the list.
	seen := map[pdfRef]bool{}
	again := func(v any) bool {
		r, ok := v.(pdfRef)
		if ok && seen[r] {
			return true
		}
		if ok {
			seen[r] = true
		}
		return false
	}
	stack := []node{{kids: []any{f.dict(f.root).get("Pages")}}}
	for len(stack) > 0 && len(pages) < pdfPages && !p.full() && f.going(1) {
		top := &stack[len(stack)-1]
		if len(top.kids) == 0 {
			stack = stack[:len(stack)-1]
			continue
		}
		kid, resources := top.kids[0], top.resources
		top.kids = top.kids[1:]
		if again(kid) {
			continue
		}
		d := f.dict(kid)
		if d == nil {
			continue
		}
		if r := f.dict(d.get("Resources")); r != nil {
			resources = r
		}
		if kids, ok := f.get(d.get("Kids")).([]any); ok {
			if !again(d.get("Kids")) {
				stack = append(stack, node{kids, resources})
			}
			continue
		}
		if !f.going(pdfStep) {
			break
		}
		text := p.page(f.contents(d), resources)
		if p.full() && text == "" {
			break
		}
		pages = append(pages, text)
	}
	return pages
}

func (f *pdfFile) contents(page pdfDict) []byte {
	streams := f.list(page.get("Contents"))
	if len(streams) == 1 {
		if s, ok := f.get(streams[0]).(*pdfStream); ok {
			return f.data(s)
		}
	}
	var b []byte
	for _, x := range streams {
		if !f.going(1) {
			return nil
		}
		if s, ok := f.get(x).(*pdfStream); ok {
			b = append(append(b, f.data(s)...), '\n')
		}
	}
	return b
}

type pdfMatrix [6]float64

var pdfIdentity = pdfMatrix{1, 0, 0, 1, 0, 0}

func (a pdfMatrix) times(b pdfMatrix) pdfMatrix {
	return pdfMatrix{
		a[0]*b[0] + a[1]*b[2], a[0]*b[1] + a[1]*b[3],
		a[2]*b[0] + a[3]*b[2], a[2]*b[1] + a[3]*b[3],
		a[4]*b[0] + a[5]*b[2] + b[4], a[4]*b[1] + a[5]*b[3] + b[5],
	}
}

// moved is the matrix after a move in its own space.
func (a pdfMatrix) moved(x, y float64) pdfMatrix {
	a[4] += x*a[0] + y*a[2]
	a[5] += x*a[1] + y*a[3]
	return a
}

func (f *pdfFile) matrix(v any) (pdfMatrix, bool) {
	list, _ := f.get(v).([]any)
	if len(list) != 6 {
		return pdfIdentity, false
	}
	var m pdfMatrix
	for i, x := range list {
		m[i] = f.number(x)
	}
	return m, true
}

// pdfState is what q saves and Q brings back.
type pdfState struct {
	matrix               pdfMatrix
	font                 *pdfFont
	size, leading        float64
	charSpace, wordSpace float64
	stretch              float64
}

// pdfPainter follows the operators of pages and writes down the text they show.
type pdfPainter struct {
	file      *pdfFile
	fonts     map[*pdfEntry]*pdfFont // by the first entry of their dictionary, which is one place in memory
	operators int                    // tokens left
	text      int                    // bytes of the pages before this one
	out       strings.Builder
	over      bool    // the text is over pdfText
	drawn     bool    // the page has text already
	x, y      float64 // where that text ends
	ux, uy    float64 // which way it runs
}

func (p *pdfPainter) full() bool { return p.over || p.operators <= 0 }

func (p *pdfPainter) page(content []byte, resources pdfDict) string {
	p.out.Reset()
	p.drawn = false
	p.run(content, resources, pdfState{matrix: pdfIdentity, stretch: 1}, 0)
	text := tidyPDFText(p.out.String())
	p.text += len(text)
	return text
}

func (p *pdfPainter) write(s string) {
	if p.text+p.out.Len()+len(s) > pdfText {
		p.over = true
		return
	}
	p.out.WriteString(s)
}

func (p *pdfPainter) run(content []byte, resources pdfDict, s pdfState, depth int) {
	f := p.file
	l := &pdfLexer{file: f, b: content, content: true, left: &p.operators}
	text, line := pdfIdentity, pdfIdentity
	var saved []pdfState
	deeper := 0 // states over pdfStates, which weren't saved
	image := false
	var a []any
	number := func(i int) float64 {
		n, _ := a[i].(float64)
		return n
	}
	// last keeps the operands that belong to the operator, and says whether they are all there.
	last := func(n int) bool {
		if len(a) < n {
			return false
		}
		a = a[len(a)-n:]
		return true
	}
	nextLine := func(x, y float64) {
		line = line.moved(x, y)
		text = line
	}
	buffer := make([]any, 0, 2*pdfOperands)
	a = buffer
	for !p.over && f.err == nil {
		v := l.value()
		if v == pdfEnd {
			return
		}
		o, ok := v.(pdfOp)
		if !ok {
			if len(a) == 2*pdfOperands {
				a = a[:copy(a, a[pdfOperands:])]
			}
			a = append(a, v)
			continue
		}
		a = a[max(0, len(a)-pdfOperands):]
		switch o {
		case "q":
			if len(saved) < pdfStates {
				saved = append(saved, s)
			} else {
				deeper++
			}
		case "Q":
			if deeper > 0 {
				deeper--
			} else if n := len(saved); n > 0 {
				s, saved = saved[n-1], saved[:n-1]
			}
		case "cm":
			if last(6) {
				s.matrix = pdfMatrix{number(0), number(1), number(2), number(3), number(4), number(5)}.times(s.matrix)
			}
		case "BT":
			text, line = pdfIdentity, pdfIdentity
		case "Tf":
			if last(2) {
				name, _ := a[0].(pdfName)
				s.font, s.size = p.font(resources, name), number(1)
			}
		case "TL":
			if last(1) {
				s.leading = number(0)
			}
		case "Tc":
			if last(1) {
				s.charSpace = number(0)
			}
		case "Tw":
			if last(1) {
				s.wordSpace = number(0)
			}
		case "Tz":
			if last(1) {
				s.stretch = number(0) / 100
			}
		case "Td":
			if last(2) {
				nextLine(number(0), number(1))
			}
		case "TD":
			if last(2) {
				s.leading = -number(1)
				nextLine(number(0), number(1))
			}
		case "T*":
			nextLine(0, -s.leading)
		case "Tm":
			if last(6) {
				line = pdfMatrix{number(0), number(1), number(2), number(3), number(4), number(5)}
				text = line
			}
		case "'", "\"":
			if o == "\"" && last(3) {
				s.wordSpace, s.charSpace = number(0), number(1)
			}
			nextLine(0, -s.leading)
			fallthrough
		case "Tj":
			if last(1) {
				b, _ := a[0].([]byte)
				text = p.show(b, &s, text)
			}
		case "TJ":
			if !last(1) {
				break
			}
			list, _ := a[0].([]any)
			for _, x := range list {
				switch x := x.(type) {
				case []byte:
					text = p.show(x, &s, text)
				case float64:
					text = text.moved(-x/1000*s.size*s.stretch, 0)
				}
			}
		case "Do":
			if last(1) && depth < pdfForms {
				name, _ := a[0].(pdfName)
				p.form(f.dict(resources.get("XObject")).get(name), resources, s, depth+1)
			}
		case "BI":
			image = true
		case "ID":
			if image {
				l.seek(imageEnd(content, l.i))
			}
			image = false
		}
		a, l.held = buffer[:0], 0
	}
}

func (p *pdfPainter) font(resources pdfDict, name pdfName) *pdfFont {
	d := p.file.dict(p.file.dict(resources.get("Font")).get(name))
	if len(d) == 0 {
		return nil
	}
	t, ok := p.fonts[&d[0]]
	if !ok {
		t = p.file.font(d)
		p.fonts[&d[0]] = t
	}
	return t
}

func (p *pdfPainter) form(v any, resources pdfDict, s pdfState, depth int) {
	f := p.file
	form, ok := f.get(v).(*pdfStream)
	if !ok || f.get(form.dict.get("Subtype")) != pdfName("Form") {
		return
	}
	if r := f.dict(form.dict.get("Resources")); r != nil {
		resources = r
	}
	if m, ok := f.matrix(form.dict.get("Matrix")); ok {
		s.matrix = m.times(s.matrix)
	}
	p.run(f.data(form), resources, s, depth)
}

// imageEnd is the place after the EI that ends an inline image: one between white space.
func imageEnd(b []byte, from int) int {
	for i := from; ; {
		k := bytes.Index(b[i:], []byte("EI"))
		if k < 0 {
			return len(b)
		}
		start := i + k
		i = start + 2
		if start > from && pdfWhite(b[start-1]) && (i == len(b) || pdfWhite(b[i])) {
			return i
		}
	}
}

// show writes the text of a string, with the space or the line that lies between it and the text before, and
// returns the text matrix after it.
func (p *pdfPainter) show(b []byte, s *pdfState, text pdfMatrix) pdfMatrix {
	t := s.font
	if t == nil {
		return text
	}
	step := 1
	if t.twoBytes {
		step = 2
	}
	for i := 0; i+step <= len(b) && !p.over && p.file.going(step); i += step {
		code := int(b[i])
		if t.twoBytes {
			code = code<<8 | int(b[i+1])
		}
		at := text.times(s.matrix)
		scale := math.Hypot(at[0], at[1])
		em := math.Abs(s.size) * scale
		ux, uy := p.ux, p.uy
		if em > 0 {
			way := math.Copysign(scale, s.size)
			ux, uy = at[0]/way, at[1]/way
		}
		if p.drawn && em > 0 {
			// Along the line and across it, so that turned text reads like any other.
			dx, dy := at[4]-p.x, at[5]-p.y
			along, across := dx*ux+dy*uy, dy*ux-dx*uy
			if math.Abs(across) > em*0.5 || ux*p.ux+uy*p.uy < 0.9 {
				p.write("\n")
			} else if along > em*0.15 || along < -em {
				p.write(" ")
			}
		}
		p.write(t.text(code))
		p.drawn = true
		wide := t.width(code) * s.size
		// The space after a letter isn't part of it: a gap is measured from the letter itself.
		end := text.moved(wide*s.stretch, 0).times(s.matrix)
		p.x, p.y, p.ux, p.uy = end[4], end[5], ux, uy
		wide += s.charSpace
		if code == ' ' && !t.twoBytes {
			wide += s.wordSpace
		}
		text = text.moved(wide*s.stretch, 0)
	}
	return text
}

// tidyPDFText makes runs of spaces one, trims the lines, and drops empty ones and characters nobody can read.
func tidyPDFText(s string) string {
	var b strings.Builder
	space, line := false, false // what stands between the last character and the next
	for _, r := range s {
		switch {
		case r == '\n':
			line = true
		case unicode.IsSpace(r):
			space = true
		case unicode.IsControl(r) || r == unicode.ReplacementChar:
		default:
			if line && b.Len() > 0 {
				b.WriteByte('\n')
			} else if space && b.Len() > 0 {
				b.WriteByte(' ')
			}
			space, line = false, false
			b.WriteRune(r)
		}
	}
	return b.String()
}
