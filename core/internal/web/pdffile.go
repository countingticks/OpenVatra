package web

import (
	"bytes"
	"compress/zlib"
	"context"
	"errors"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"
)

// ErrPDF: the file is broken, encrypted, over a limit, or has no text to read.
var ErrPDF = errors.New("PDF without readable text")

// Limits for files that anyone can put on the web, about three times the most of nine real ones.
const (
	pdfObjects  = 300_000   // objects in a file; the most of nine real ones is 71,000
	pdfValues   = 6_000_000 // numbers, names, strings, lists and dictionaries kept in all; 1.7 million
	pdfInflated = 64 << 20  // bytes unpacked in all; 19 MB
	pdfDepth    = 40        // lists and dictionaries inside each other
)

const (
	pdfStep    = 64 << 10      // bytes read between two looks at the context
	pdfKeys    = 65_536        // keys kept of one dictionary, so that sorting them stays short
	pdfHeld    = 262_144       // values kept in the lists before one operator
	pdfMaxID   = 1_000_000_000 // the highest object number
	pdfHops    = 10            // references followed one after another
	pdfInterns = 65_536        // short names and words kept once instead of each time
	pdfIntern  = 64            // bytes of the longest of those
)

// The values of a PDF. A number is a float64, a string a []byte, a list a []any, and null is nil.
type (
	pdfName string
	pdfOp   string
	pdfRef  int
	// pdfMark is a bracket ('<' and '>' for those of a dictionary) or the end of the data.
	pdfMark byte
	// pdfDict is sorted by key: a map takes ten times the memory of a small dictionary.
	pdfDict  []pdfEntry
	pdfEntry struct {
		key   pdfName
		value any
	}
	pdfStream struct {
		dict pdfDict
		raw  []byte
	}
)

const pdfEnd pdfMark = 0

func (d pdfDict) get(key pdfName) any {
	i, ok := slices.BinarySearchFunc(d, key, func(e pdfEntry, k pdfName) int {
		return strings.Compare(string(e.key), string(k))
	})
	if !ok {
		return nil
	}
	return d[i].value
}

type pdfObject struct {
	value any
	at    int // where it stands in the file, to know which of two is newer
}

type pdfFile struct {
	ctx     context.Context
	objects map[int]pdfObject
	root    any
	count   int
	values  int
	left    int // bytes that may still be unpacked
	work    int
	err     error // the first limit gone over, or the context's error; every lexer is at its end after it
	names   map[string]any
	words   map[string]any
	unzip   io.Reader
}

// openPDF finds the objects by looking through the file, not by its cross-reference table, which is often broken.
func openPDF(ctx context.Context, file []byte) (*pdfFile, error) {
	f := &pdfFile{
		ctx:     ctx,
		objects: map[int]pdfObject{},
		left:    pdfInflated,
		names:   map[string]any{},
		words:   map[string]any{},
	}
	for _, s := range f.scan(file) {
		f.unpack(s)
	}
	if f.dict(f.root) == nil {
		newest := -1
		for _, o := range f.objects {
			if d, ok := o.value.(pdfDict); ok && o.at > newest && f.get(d.get("Type")) == pdfName("Catalog") {
				f.root, newest = d, o.at
			}
		}
	}
	if f.err != nil {
		return nil, f.err
	}
	return f, nil
}

func (f *pdfFile) fail(err error) {
	if f.err == nil {
		f.err = err
	}
}

// going counts work done, looks at the context every pdfStep of it, and says whether to go on.
func (f *pdfFile) going(work int) bool {
	f.work += work
	if f.work >= pdfStep {
		f.work = 0
		if err := f.ctx.Err(); err != nil {
			f.fail(err)
		}
	}
	return f.err == nil
}

// keep counts values that stay in memory.
func (f *pdfFile) keep(n int) {
	f.values += n
	if f.values > pdfValues {
		f.fail(ErrPDF)
	}
}

type pdfPacked struct {
	stream *pdfStream
	at     int
}

// position puts the objects of a stream where that stream stands, in their own order.
func position(object, index int) int { return object<<20 | index }

// scan keeps the objects that stand in the file itself, and returns the streams that hold others, in order.
func (f *pdfFile) scan(file []byte) []pdfPacked {
	var packed []pdfPacked
	l := &pdfLexer{file: f, b: file}
	object, trailer := -1, -1
	for at := 0; f.going(1); {
		object = nextWord(file, "obj", at, object)
		trailer = nextWord(file, "trailer", at, trailer)
		if trailer < object {
			start := trailer + len("trailer")
			l.seek(start)
			d, _ := l.value().(pdfDict)
			f.trailer(d)
			at = l.end(start)
			continue
		}
		if object == len(file) {
			break
		}
		start := object + len("obj")
		id, ok := objectID(file, at, object)
		if !ok {
			at = start
			continue
		}
		f.count++
		if f.count > pdfObjects {
			f.fail(ErrPDF)
			break
		}
		l.seek(start)
		v := l.object()
		at = l.end(start)
		if d, ok := v.(pdfDict); ok && !l.cut {
			if s, end := l.stream(d); s != nil {
				v, at = s, end
				switch d.get("Type") {
				case pdfName("XRef"):
					f.trailer(d)
				case pdfName("ObjStm"):
					packed = append(packed, pdfPacked{s, f.count})
				}
			}
		}
		f.put(id, v, position(f.count, 0))
	}
	return packed
}

// nextWord is where the word stands next, from at on; known is the last answer, so that the file is searched once.
func nextWord(file []byte, word string, at, known int) int {
	if known >= at {
		return known
	}
	if i := bytes.Index(file[at:], []byte(word)); i >= 0 {
		return at + i
	}
	return len(file)
}

// objectID reads the numbers in front of an obj, backwards and not beyond from.
func objectID(file []byte, from, obj int) (int, bool) {
	if after := obj + len("obj"); after < len(file) && pdfRegular(file[after]) {
		return 0, false
	}
	i := obj
	back := func(is func(byte) bool) []byte {
		end := i
		for i > from && is(file[i-1]) {
			i--
		}
		return file[i:end]
	}
	digit := func(c byte) bool { return c >= '0' && c <= '9' }
	if len(back(pdfWhite)) == 0 {
		return 0, false
	}
	if n := len(back(digit)); n == 0 || n > 5 {
		return 0, false
	}
	if len(back(pdfWhite)) == 0 {
		return 0, false
	}
	digits := back(digit)
	if len(digits) == 0 || len(digits) > 10 {
		return 0, false
	}
	id, err := strconv.Atoi(string(digits))
	return id, err == nil && id <= pdfMaxID
}

func (f *pdfFile) trailer(d pdfDict) {
	if d.get("Encrypt") != nil {
		f.fail(ErrPDF)
	}
	if root := d.get("Root"); root != nil {
		f.root = root
	}
}

func (f *pdfFile) put(id int, v any, at int) {
	if old, ok := f.objects[id]; !ok || at >= old.at {
		f.objects[id] = pdfObject{v, at}
	}
}

// unpack reads the objects inside a stream: pairs of a number and an offset, then the objects.
func (f *pdfFile) unpack(p pdfPacked) {
	body := f.data(p.stream)
	first, ok := pdfInt(f.get(p.stream.dict.get("First")), len(body))
	n, okN := pdfInt(f.get(p.stream.dict.get("N")), pdfObjects)
	if !ok || !okN {
		return
	}
	head, l := &pdfLexer{file: f, b: body}, &pdfLexer{file: f, b: body}
	for i := range n {
		id, okID := pdfInt(head.token(), pdfMaxID)
		offset, okOffset := pdfInt(head.token(), len(body)-first)
		if !okID || !okOffset || f.err != nil {
			return
		}
		f.count++
		if f.count > pdfObjects {
			f.fail(ErrPDF)
			return
		}
		l.seek(first + offset)
		f.put(id, l.object(), position(p.at, i+1))
	}
}

// pdfInt is a number of the file as an int from 0 to most; anything else is not ok.
func pdfInt(v any, most int) (int, bool) {
	n, ok := v.(float64)
	if !ok || !(n >= 0 && n <= float64(most)) {
		return 0, false
	}
	return int(n), true
}

// get follows references to a value.
func (f *pdfFile) get(v any) any {
	for range pdfHops {
		r, ok := v.(pdfRef)
		if !ok {
			return v
		}
		v = f.objects[int(r)].value
	}
	return nil
}

func (f *pdfFile) number(v any) float64 {
	n, _ := f.get(v).(float64)
	return n
}

func (f *pdfFile) dict(v any) pdfDict {
	switch v := f.get(v).(type) {
	case pdfDict:
		return v
	case *pdfStream:
		return v.dict
	}
	return nil
}

// list is a list, or a single value as a list of one.
func (f *pdfFile) list(v any) []any {
	switch v := f.get(v).(type) {
	case nil:
		return nil
	case []any:
		return v
	default:
		return []any{v}
	}
}

// data unpacks a stream. Every call counts against pdfInflated, for a stream without a filter too: a page can
// name the same one a million times.
func (f *pdfFile) data(s *pdfStream) []byte {
	for _, p := range f.list(s.dict.get("DecodeParms")) {
		if !f.going(1) || f.number(f.dict(p).get("Predictor")) > 1 {
			return nil
		}
	}
	b := s.raw
	filters := f.list(s.dict.get("Filter"))
	if len(filters) == 0 && !f.take(len(b)) {
		return nil
	}
	for _, x := range filters {
		// Setting up the unpacking is work too, whatever comes out.
		if !f.going(pdfStep / 4) {
			return nil
		}
		if n := f.get(x); n != pdfName("FlateDecode") && n != pdfName("Fl") {
			return nil
		}
		b = f.inflate(b)
	}
	return b
}

func (f *pdfFile) take(n int) bool {
	if n > f.left {
		f.left = 0
		f.fail(ErrPDF)
		return false
	}
	f.left -= n
	return f.going(n)
}

func (f *pdfFile) inflate(b []byte) []byte {
	var err error
	if z, ok := f.unzip.(zlib.Resetter); ok {
		err = z.Reset(bytes.NewReader(b), nil)
	} else {
		var z io.ReadCloser
		if z, err = zlib.NewReader(bytes.NewReader(b)); err == nil {
			f.unzip = z
		}
	}
	if err != nil {
		return nil
	}
	// An error is a stream that breaks off, or a limit, which is in f.err.
	out, _ := io.ReadAll(pdfInflater{f})
	if f.err != nil {
		return nil
	}
	return out
}

type pdfInflater struct{ file *pdfFile }

func (r pdfInflater) Read(p []byte) (int, error) {
	n, err := r.file.unzip.Read(p[:min(len(p), r.file.left+1)])
	if !r.file.take(n) {
		return 0, r.file.err
	}
	return n, err
}

func pdfWhite(c byte) bool {
	return c == ' ' || c == '\n' || c == '\r' || c == '\t' || c == '\f' || c == 0
}

func pdfRegular(c byte) bool {
	switch c {
	case '(', ')', '<', '>', '[', ']', '{', '}', '/', '%':
		return false
	}
	return !pdfWhite(c)
}

// pdfLexer reads values from bytes. All parsing goes through it.
type pdfLexer struct {
	file  *pdfFile
	b     []byte
	i     int
	stop  int // the context is looked at before reading on from here
	from  int // where the last token starts
	depth int
	cut   bool // the data ended inside a value
	stack []any

	// For page content and character maps, whose values aren't kept: only there strings have their bytes, since
	// nothing reads those of objects.
	content bool
	left    *int // tokens that may still be read
	held    int  // values kept in lists since the last operator
}

func (l *pdfLexer) seek(i int) { l.i, l.stop, l.cut = i, i, false }

// end is where to search on after a value. One that the data ended in may have swallowed other objects.
func (l *pdfLexer) end(start int) int {
	if l.cut {
		return start
	}
	return l.i
}

// more says whether there is a byte to read.
func (l *pdfLexer) more() bool {
	if l.i < l.stop {
		return true
	}
	if l.i >= len(l.b) || !l.file.going(pdfStep) {
		return false
	}
	l.stop = min(len(l.b), l.i+pdfStep)
	return true
}

func (l *pdfLexer) space() {
	for l.more() {
		c := l.b[l.i]
		if c == '%' {
			for l.more() && l.b[l.i] != '\n' && l.b[l.i] != '\r' {
				l.i++
			}
		} else if !pdfWhite(c) {
			return
		} else {
			l.i++
		}
	}
}

func (l *pdfLexer) regular() []byte {
	start := l.i
	for l.more() && pdfRegular(l.b[l.i]) {
		l.i++
	}
	return l.b[start:l.i]
}

// token reads a number, a string, a name, an operator or a mark.
func (l *pdfLexer) token() any {
	l.space()
	l.from = l.i
	if !l.more() {
		return pdfEnd
	}
	if l.left != nil {
		if *l.left <= 0 {
			return pdfEnd
		}
		*l.left--
	}
	c := l.b[l.i]
	if pdfRegular(c) {
		return l.word(l.regular())
	}
	l.i++
	switch c {
	case '/':
		return l.name(l.regular())
	case '(':
		return l.literal()
	case '<', '>':
		if l.more() && l.b[l.i] == c {
			l.i++
			return pdfMark(c)
		}
		if c == '<' {
			return l.hex()
		}
		return pdfMark(c)
	case '[', ']':
		return pdfMark(c)
	}
	return pdfOp(c)
}

func (l *pdfLexer) word(t []byte) any {
	if c := t[0]; c >= '0' && c <= '9' || c == '-' || c == '+' || c == '.' {
		n, err := strconv.ParseFloat(string(t), 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return nil
		}
		return n
	}
	if len(t) > pdfIntern {
		return nil
	}
	if v, ok := l.file.words[string(t)]; ok {
		return v
	}
	var v any
	if s := string(t); s != "true" && s != "false" && s != "null" {
		v = pdfOp(s)
	}
	if len(l.file.words) < pdfInterns {
		l.file.words[string(t)] = v
	}
	return v
}

func (l *pdfLexer) name(t []byte) any {
	if bytes.IndexByte(t, '#') >= 0 {
		o := make([]byte, 0, len(t))
		for i := 0; i < len(t); i++ {
			if t[i] == '#' && i+2 < len(t) {
				if v, err := strconv.ParseUint(string(t[i+1:i+3]), 16, 8); err == nil {
					o = append(o, byte(v))
					i += 2
					continue
				}
			}
			o = append(o, t[i])
		}
		t = o
	}
	if v, ok := l.file.names[string(t)]; ok {
		return v
	}
	if !l.content {
		l.file.keep(1 + len(t)/16) // its bytes, besides the value that points to them
	}
	v := any(pdfName(t))
	if len(t) <= pdfIntern && len(l.file.names) < pdfInterns {
		l.file.names[string(t)] = v
	}
	return v
}

func (l *pdfLexer) hex() any {
	var o []byte
	high, half := byte(0), false
	for {
		if !l.more() {
			l.cut = true
			break
		}
		c := l.b[l.i]
		l.i++
		if c == '>' {
			break
		}
		switch {
		case c >= '0' && c <= '9':
			c -= '0'
		case c >= 'a' && c <= 'f':
			c -= 'a' - 10
		case c >= 'A' && c <= 'F':
			c -= 'A' - 10
		default:
			continue
		}
		if !half {
			high = c << 4
		} else if l.content {
			o = append(o, high|c)
		}
		half = !half
	}
	if half && l.content {
		o = append(o, high)
	}
	return o
}

func (l *pdfLexer) literal() any {
	var o []byte
	for open := 1; ; {
		if !l.more() {
			l.cut = true
			return o
		}
		c := l.b[l.i]
		l.i++
		switch c {
		case '(':
			open++
		case ')':
			if open--; open == 0 {
				return o
			}
		case '\r':
			l.newline()
			c = '\n'
		case '\\':
			var ok bool
			if c, ok = l.escape(); !ok {
				continue
			}
		}
		if l.content {
			o = append(o, c)
		}
	}
}

// newline skips the second half of a line end of two bytes.
func (l *pdfLexer) newline() {
	if l.more() && l.b[l.i] == '\n' {
		l.i++
	}
}

// escape reads what follows a backslash; a line end there is no character at all.
func (l *pdfLexer) escape() (byte, bool) {
	if !l.more() {
		return 0, false
	}
	c := l.b[l.i]
	l.i++
	switch c {
	case 'n':
		return '\n', true
	case 'r':
		return '\r', true
	case 't':
		return '\t', true
	case 'b':
		return '\b', true
	case 'f':
		return '\f', true
	case '\r':
		l.newline()
		return 0, false
	case '\n':
		return 0, false
	}
	if c < '0' || c > '7' {
		return c, true
	}
	v := int(c - '0')
	for k := 0; k < 2 && l.more() && l.b[l.i] >= '0' && l.b[l.i] <= '7'; k++ {
		v = v*8 + int(l.b[l.i]-'0')
		l.i++
	}
	return byte(v), true
}

// value reads a token, or a whole list or dictionary.
func (l *pdfLexer) value() any {
	t := l.token()
	open, ok := t.(pdfMark)
	if !ok || open != '[' && open != '<' {
		return t
	}
	if l.depth >= pdfDepth {
		l.skip()
		return nil
	}
	start := len(l.stack)
	l.depth++
	l.fill(start)
	l.depth--
	items := l.stack[start:]
	l.stack = l.stack[:start]
	if open == '[' {
		return append(make([]any, 0, len(items)), items...)
	}
	d := make(pdfDict, 0, min(len(items)/2, pdfKeys))
	for i := 0; i+1 < len(items) && len(d) < pdfKeys; i++ {
		if k, ok := items[i].(pdfName); ok {
			d = append(d, pdfEntry{k, items[i+1]})
			i++
		}
	}
	slices.SortStableFunc(d, func(a, b pdfEntry) int { return strings.Compare(string(a.key), string(b.key)) })
	// Of a key that is there twice the last one counts.
	n := 0
	for i := range d {
		if n > 0 && d[n-1].key == d[i].key {
			n--
		}
		d[n] = d[i]
		n++
	}
	return d[:n]
}

// fill puts the values up to the closing bracket on the stack, from start on.
func (l *pdfLexer) fill(start int) {
	for {
		v := l.value()
		switch t := v.(type) {
		case pdfMark:
			l.cut = l.cut || t == pdfEnd
			return
		case pdfOp:
			if t == "endobj" {
				// The bracket is missing. Those around this one end here too.
				l.i = l.from
				return
			}
			if n := len(l.stack); t == "R" && n >= start+2 {
				if r, ok := pdfReference(l.stack[n-2], l.stack[n-1]); ok {
					l.stack = append(l.stack[:n-2], r)
					continue
				}
			}
			v = nil
		}
		if !l.content {
			l.file.keep(1)
		} else if l.held++; l.held > pdfHeld {
			continue
		}
		l.stack = append(l.stack, v)
	}
}

func pdfReference(id, generation any) (any, bool) {
	if _, ok := generation.(float64); !ok {
		return nil, false
	}
	if _, ok := id.(float64); !ok {
		return nil, false
	}
	n, ok := pdfInt(id, pdfMaxID)
	if !ok {
		return nil, true
	}
	return pdfRef(n), true
}

// skip passes over a list or dictionary that is too deep, without going deeper itself.
func (l *pdfLexer) skip() {
	for open := 1; open > 0; {
		switch l.token() {
		case pdfMark('['), pdfMark('<'):
			open++
		case pdfMark(']'), pdfMark('>'):
			open--
		case pdfOp("endobj"):
			l.i = l.from
			return
		case pdfEnd:
			l.cut = true
			return
		}
	}
}

// object reads the value of an object, which can be a reference.
func (l *pdfLexer) object() any {
	l.file.keep(1)
	v := l.value()
	switch v.(type) {
	case pdfMark, pdfOp:
		return nil
	case float64:
		i := l.i
		generation := l.token()
		if l.token() == pdfOp("R") {
			if r, ok := pdfReference(v, generation); ok {
				return r
			}
		}
		l.seek(i)
	}
	return v
}

// stream is the stream that follows its dictionary, and where it ends; nil when none follows.
func (l *pdfLexer) stream(d pdfDict) (*pdfStream, int) {
	i := l.i
	l.space()
	if !bytes.HasPrefix(l.b[l.i:], []byte("stream")) {
		l.seek(i)
		return nil, 0
	}
	start := l.i + len("stream")
	if start < len(l.b) && l.b[start] == '\r' {
		start++
	}
	if start < len(l.b) && l.b[start] == '\n' {
		start++
	}
	rest := l.b[start:]
	if n, ok := pdfInt(d.get("Length"), len(rest)); ok {
		after := bytes.TrimLeft(rest[n:min(n+20, len(rest))], "\r\n\t ")
		if bytes.HasPrefix(after, []byte("endstream")) {
			return &pdfStream{d, rest[:n]}, start + n
		}
	}
	n := bytes.Index(rest, []byte("endstream"))
	if n < 0 {
		n = len(rest)
	}
	return &pdfStream{d, rest[:n]}, start + n
}
