package web

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf16"
)

const (
	pdfMaxCode   = 65_535
	pdfCodeText  = 512 // bytes one code can stand for in a character map
	pdfFontCost  = 64  // what a font counts as in values, for its tables
	pdfSpansBack = 16  // spans looked at for a code when they overlap
)

// pdfFont is what is needed of a font: the text and the width of a code.
type pdfFont struct {
	twoBytes bool
	unicode  pdfCodes[string]
	names    map[int]string // from Differences
	widths   pdfCodes[float64]
	other    float64 // width of the codes without one
	unit     float64 // of the widths, in text space
}

// pdfCodes holds values for codes. A range stays one entry: thousands of fonts can each name a full one.
type pdfCodes[T any] struct {
	single map[int]T
	spans  []pdfSpan[T]
}

type pdfSpan[T any] struct {
	first, last int
	value       T
}

func (c *pdfCodes[T]) set(code int, v T) {
	if c.single == nil {
		c.single = map[int]T{}
	}
	c.single[code] = v
}

func (c *pdfCodes[T]) sort() {
	slices.SortStableFunc(c.spans, func(a, b pdfSpan[T]) int { return cmp.Compare(a.first, b.first) })
}

// get also returns how far into its range the code is.
func (c *pdfCodes[T]) get(code int) (v T, offset int, ok bool) {
	if v, ok = c.single[code]; ok {
		return v, 0, true
	}
	i, _ := slices.BinarySearchFunc(c.spans, code+1, func(s pdfSpan[T], k int) int { return cmp.Compare(s.first, k) })
	for k := i - 1; k >= max(0, i-pdfSpansBack); k-- {
		if s := c.spans[k]; code <= s.last {
			return s.value, code - s.first, true
		}
	}
	return v, 0, false
}

// text is what a code stands for, "" when it isn't known.
func (t *pdfFont) text(code int) string {
	if s, offset, ok := t.unicode.get(code); ok {
		if offset == 0 {
			return s
		}
		r := []rune(s)
		r[len(r)-1] += rune(offset)
		return string(r)
	}
	if t.twoBytes {
		return ""
	}
	if s, ok := t.names[code]; ok {
		return s
	}
	return windows1252(code)
}

func (t *pdfFont) width(code int) float64 {
	w, _, ok := t.widths.get(code)
	if !ok {
		w = t.other
	}
	return w * t.unit
}

var windows1252High = []rune("€\x00‚ƒ„…†‡ˆ‰Š‹Œ\x00Ž\x00\x00‘’“”•–—˜™š›œ\x00žŸ")

func windows1252(code int) string {
	if code >= 128 && code < 160 {
		code = int(windows1252High[code-128])
	}
	if code < 32 {
		return ""
	}
	return string(rune(code))
}

func (f *pdfFile) font(d pdfDict) *pdfFont {
	f.keep(pdfFontCost)
	t := &pdfFont{other: 500, unit: 0.001}
	kind := f.get(d.get("Subtype"))
	t.twoBytes = kind == pdfName("Type0")
	if s, ok := f.get(d.get("ToUnicode")).(*pdfStream); ok {
		f.readUnicode(t, f.data(s))
	}
	if t.twoBytes {
		t.other = 1000
		if below := f.list(d.get("DescendantFonts")); len(below) > 0 {
			f.readWideWidths(t, f.dict(below[0]))
		}
		return t
	}
	f.readDifferences(t, f.dict(d.get("Encoding")))
	first, ok := pdfInt(f.get(d.get("FirstChar")), pdfMaxCode)
	if d.get("FirstChar") == nil {
		ok = true
	}
	if ok {
		f.readWidths(t, first, f.get(d.get("Widths")))
	}
	if kind == pdfName("Type3") {
		// Its letters are drawings with a scale of their own.
		if m, ok := f.matrix(d.get("FontMatrix")); ok {
			t.unit = m[0]
		}
	}
	return t
}

func (f *pdfFile) readDifferences(t *pdfFont, encoding pdfDict) {
	list, _ := f.get(encoding.get("Differences")).([]any)
	code, ok := 0, true
	for _, x := range list {
		if !f.going(1) {
			return
		}
		switch x := f.get(x).(type) {
		case float64:
			code, ok = pdfInt(x, pdfMaxCode)
		case pdfName:
			if s := glyphText(string(x)); ok && code < 256 && s != "" {
				if t.names == nil {
					t.names = map[int]string{}
				}
				f.keep(1)
				t.names[code] = s
			}
			code++
		}
	}
}

// glyphText is the text of a glyph's name; "" when the name says nothing.
func glyphText(name string) string {
	if i := strings.IndexByte(name, '.'); i > 0 {
		name = name[:i] // a variant, like one.oldstyle
	}
	if s, ok := glyphNames[name]; ok {
		return s
	}
	if len(name) == 1 {
		return name
	}
	if len(name) >= 7 && name[:3] == "uni" {
		if v, err := strconv.ParseUint(name[3:7], 16, 16); err == nil {
			return string(rune(v))
		}
	}
	return ""
}

// readWidths takes the widths of a list for the codes from first on.
func (f *pdfFile) readWidths(t *pdfFont, first int, v any) {
	list, _ := v.([]any)
	for i, x := range list {
		if first+i > pdfMaxCode || !f.going(1) {
			return
		}
		f.keep(1)
		t.widths.set(first+i, f.number(x))
	}
}

// readWideWidths reads W: a code and a list of widths, or two codes and the width of all from one to the other.
func (f *pdfFile) readWideWidths(t *pdfFont, d pdfDict) {
	if w, ok := f.get(d.get("DW")).(float64); ok {
		t.other = w
	}
	list, _ := f.get(d.get("W")).([]any)
	for i := 0; i+1 < len(list) && f.going(1); {
		first, ok := pdfInt(f.get(list[i]), pdfMaxCode)
		second := f.get(list[i+1])
		if widths, isList := second.([]any); isList {
			if ok {
				f.readWidths(t, first, widths)
			}
			i += 2
			continue
		}
		if i+2 >= len(list) {
			break
		}
		if last, isNumber := second.(float64); ok && isNumber && last >= float64(first) {
			f.keep(1)
			t.widths.spans = append(t.widths.spans,
				pdfSpan[float64]{first, int(min(last, pdfMaxCode)), f.number(list[i+2])})
		}
		i += 3
	}
	t.widths.sort()
}

// readUnicode reads a ToUnicode character map.
func (f *pdfFile) readUnicode(t *pdfFont, b []byte) {
	left := len(b)
	l := &pdfLexer{file: f, b: b, content: true, left: &left}
	keep := func(s string) string {
		f.keep(1 + len(s)/16)
		return s
	}
	var a []any
	for f.err == nil {
		v := l.value()
		if v == pdfEnd {
			break
		}
		o, ok := v.(pdfOp)
		if !ok {
			if len(a) < pdfHeld {
				a = append(a, v)
			}
			continue
		}
		switch o {
		case "endbfchar":
			for i := 0; i+1 < len(a) && f.going(1); i += 2 {
				if s := utf16Text(a[i+1]); s != "" && codeOf(a[i]) <= pdfMaxCode {
					t.unicode.set(codeOf(a[i]), keep(s))
				}
			}
		case "endbfrange":
			for i := 0; i+2 < len(a) && f.going(1); i += 3 {
				first, last := codeOf(a[i]), min(codeOf(a[i+1]), pdfMaxCode)
				if list, ok := a[i+2].([]any); ok {
					for j, x := range list {
						if first+j > last || !f.going(1) {
							break
						}
						if s := utf16Text(x); s != "" {
							t.unicode.set(first+j, keep(s))
						}
					}
				} else if s := utf16Text(a[i+2]); s != "" && first <= last {
					t.unicode.spans = append(t.unicode.spans, pdfSpan[string]{first, last, keep(s)})
				}
			}
		}
		a, l.held = a[:0], 0
	}
	t.unicode.sort()
}

// codeOf is the code a string stands for; over pdfMaxCode when it is none.
func codeOf(v any) int {
	b, _ := v.([]byte)
	if len(b) == 0 {
		return pdfMaxCode + 1
	}
	n := 0
	for _, c := range b {
		if n = n<<8 | int(c); n > pdfMaxCode {
			return pdfMaxCode + 1
		}
	}
	return n
}

func utf16Text(v any) string {
	b, _ := v.([]byte)
	if len(b) > pdfCodeText {
		return ""
	}
	if len(b) == 1 {
		return string(rune(b[0]))
	}
	u := make([]uint16, 0, len(b)/2)
	for i := 0; i+1 < len(b); i += 2 {
		u = append(u, uint16(b[i])<<8|uint16(b[i+1]))
	}
	return string(utf16.Decode(u))
}

// glyphNames has the names of Adobe's glyph list for Latin text and its punctuation.
var glyphNames = func() map[string]string {
	m := map[string]string{"space": " ", "nbspace": " ", "fi": "fi", "fl": "fl", "ff": "ff", "ffi": "ffi", "ffl": "ffl"}
	f := strings.Fields(glyphList)
	for i := 0; i+1 < len(f); i += 2 {
		m[f[i]] = f[i+1]
	}
	return m
}()

const glyphList = `
zero 0 one 1 two 2 three 3 four 4 five 5 six 6 seven 7 eight 8 nine 9
exclam ! quotedbl " numbersign # dollar $ percent % ampersand & quotesingle ' parenleft ( parenright ) asterisk *
plus + comma , hyphen - period . slash / colon : semicolon ; less < equal = greater > question ? at @
bracketleft [ backslash \ bracketright ] asciicircum ^ underscore _ grave ` + "`" + ` braceleft { bar | braceright }
asciitilde ~ quoteleft ‘ quoteright ’ quotedblleft “ quotedblright ” quotesinglbase ‚ quotedblbase „
guilsinglleft ‹ guilsinglright › guillemotleft « guillemotright » endash – emdash — bullet • ellipsis …
dagger † daggerdbl ‡ perthousand ‰ minus − multiply × divide ÷ plusminus ± notequal ≠ lessequal ≤ greaterequal ≥
approxequal ≈ infinity ∞ fraction ⁄ onehalf ½ onequarter ¼ threequarters ¾ onesuperior ¹ twosuperior ² threesuperior ³
degree ° section § paragraph ¶ copyright © registered ® trademark ™ periodcentered · exclamdown ¡ questiondown ¿
Euro € cent ¢ sterling £ yen ¥ currency ¤ florin ƒ brokenbar ¦ logicalnot ¬ ordfeminine ª ordmasculine º mu µ
acute ´ dieresis ¨ macron ¯ cedilla ¸ circumflex ˆ tilde ˜ breve ˘ caron ˇ ring ˚ ogonek ˛ dotaccent ˙ hungarumlaut ˝
AE Æ ae æ OE Œ oe œ Oslash Ø oslash ø Eth Ð eth ð Thorn Þ thorn þ germandbls ß dotlessi ı Lslash Ł lslash ł
Dcroat Đ dcroat đ Hbar Ħ hbar ħ Tbar Ŧ tbar ŧ Eng Ŋ eng ŋ kgreenlandic ĸ longs ſ IJ IJ ij ij
Agrave À Aacute Á Acircumflex Â Atilde Ã Adieresis Ä Aring Å Amacron Ā Abreve Ă Aogonek Ą
agrave à aacute á acircumflex â atilde ã adieresis ä aring å amacron ā abreve ă aogonek ą
Ccedilla Ç Cacute Ć Ccircumflex Ĉ Cdotaccent Ċ Ccaron Č ccedilla ç cacute ć ccircumflex ĉ cdotaccent ċ ccaron č
Dcaron Ď dcaron ď Egrave È Eacute É Ecircumflex Ê Edieresis Ë Emacron Ē Ebreve Ĕ Edotaccent Ė Eogonek Ę Ecaron Ě
egrave è eacute é ecircumflex ê edieresis ë emacron ē ebreve ĕ edotaccent ė eogonek ę ecaron ě
Gcircumflex Ĝ Gbreve Ğ Gdotaccent Ġ Gcommaaccent Ģ gcircumflex ĝ gbreve ğ gdotaccent ġ gcommaaccent ģ
Hcircumflex Ĥ hcircumflex ĥ Igrave Ì Iacute Í Icircumflex Î Idieresis Ï Itilde Ĩ Imacron Ī Ibreve Ĭ Iogonek Į
Idotaccent İ igrave ì iacute í icircumflex î idieresis ï itilde ĩ imacron ī ibreve ĭ iogonek į
Jcircumflex Ĵ jcircumflex ĵ Kcommaaccent Ķ kcommaaccent ķ Lacute Ĺ Lcommaaccent Ļ Lcaron Ľ Ldot Ŀ
lacute ĺ lcommaaccent ļ lcaron ľ ldot ŀ Ntilde Ñ Nacute Ń Ncommaaccent Ņ Ncaron Ň
ntilde ñ nacute ń ncommaaccent ņ ncaron ň Ograve Ò Oacute Ó Ocircumflex Ô Otilde Õ Odieresis Ö Omacron Ō Obreve Ŏ
Ohungarumlaut Ő ograve ò oacute ó ocircumflex ô otilde õ odieresis ö omacron ō obreve ŏ ohungarumlaut ő
Racute Ŕ Rcommaaccent Ŗ Rcaron Ř racute ŕ rcommaaccent ŗ rcaron ř Sacute Ś Scircumflex Ŝ Scedilla Ş Scommaaccent Ș
Scaron Š sacute ś scircumflex ŝ scedilla ş scommaaccent ș scaron š Tcedilla Ţ Tcommaaccent Ț Tcaron Ť
tcedilla ţ tcommaaccent ț tcaron ť Ugrave Ù Uacute Ú Ucircumflex Û Udieresis Ü Utilde Ũ Umacron Ū Ubreve Ŭ Uring Ů
Uhungarumlaut Ű Uogonek Ų ugrave ù uacute ú ucircumflex û udieresis ü utilde ũ umacron ū ubreve ŭ uring ů
uhungarumlaut ű uogonek ų Wcircumflex Ŵ wcircumflex ŵ Yacute Ý Ycircumflex Ŷ Ydieresis Ÿ yacute ý ycircumflex ŷ
ydieresis ÿ Zacute Ź Zdotaccent Ż Zcaron Ž zacute ź zdotaccent ż zcaron ž
`
