package attachments

import (
	"encoding/xml"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
)

const (
	maxCells = 100_000
	// maxColumn is Excel's last column, XFD.
	maxColumn = 16_384
	// maxDay is 9999-12-31 as a day number.
	maxDay = 2_958_465
	// maxTextBytes stops the reading early; a character takes at most 4 bytes.
	maxTextBytes = 4 * MaxTextRunes
)

const cellsNote = "(Only the first 100,000 cells were read.)"

type numberKind int

const (
	plainNumber numberKind = iota
	dateNumber
	durationNumber
)

type workbook struct {
	strings  []string
	styles   []numberKind // by the cell's s
	date1904 bool
	cells    int
	cut      bool // cells past maxCells were left out
	text     strings.Builder
}

type sheetRef struct{ name, id string }

func xlsxText(p *parts) (string, error) {
	body, err := p.read("xl/workbook.xml")
	if err != nil {
		return "", err
	}
	w := &workbook{}
	var sheets []sheetRef
	err = walkXML(body, func(t xml.StartElement) {
		switch t.Name.Local {
		case "sheet":
			sheets = append(sheets, sheetRef{name: attrOf(t, "name"), id: relationID(t)})
		case "workbookPr":
			on := attrOf(t, "date1904")
			w.date1904 = on == "1" || on == "true" || on == "on"
		}
	}, nil, nil)
	if err != nil {
		return "", err
	}
	rels, err := p.relations("xl/workbook.xml")
	if err != nil {
		return "", err
	}
	shared := "xl/sharedStrings.xml"
	for _, r := range rels {
		if r.kind == "sharedStrings" {
			shared = r.target
		}
	}
	if w.strings, err = sharedStrings(p, shared); err != nil {
		return "", err
	}
	if w.styles, err = cellStyles(p); err != nil {
		return "", err
	}
	for _, s := range sheets {
		r := rels[s.id]
		if r.kind != "worksheet" {
			continue
		}
		body, err := p.read(r.target)
		if err != nil {
			return "", err
		}
		if err := w.sheet(strings.Join(strings.Fields(s.name), " "), body); err != nil {
			return "", err
		}
		if w.cut {
			w.text.WriteString("\n\n" + cellsNote)
			break
		}
	}
	return w.text.String(), nil
}

// stringItem gathers the t elements of a shared or inline string, leaving out the phonetic runs (rPh).
type stringItem struct {
	text      strings.Builder
	inT, inPh int
}

func (s *stringItem) start(local string) {
	switch local {
	case "t":
		s.inT++
	case "rPh":
		s.inPh++
	}
}

func (s *stringItem) end(local string) {
	switch local {
	case "t":
		s.inT--
	case "rPh":
		s.inPh--
	}
}

func (s *stringItem) chars(b []byte) {
	if s.inT > 0 && s.inPh == 0 {
		s.text.Write(b)
	}
}

func oneLine(s string) string { return strings.Join(strings.Fields(s), " ") }

func sharedStrings(p *parts, name string) ([]string, error) {
	if !p.has(name) {
		return nil, nil
	}
	body, err := p.read(name)
	if err != nil {
		return nil, err
	}
	var out []string
	var item stringItem
	err = walkXML(body, func(t xml.StartElement) {
		if t.Name.Local == "si" {
			item = stringItem{}
		}
		item.start(t.Name.Local)
	}, func(n xml.Name) {
		item.end(n.Local)
		if n.Local == "si" {
			out = append(out, oneLine(item.text.String()))
		}
	}, item.chars)
	return out, err
}

func cellStyles(p *parts) ([]numberKind, error) {
	const name = "xl/styles.xml"
	if !p.has(name) {
		return nil, nil
	}
	body, err := p.read(name)
	if err != nil {
		return nil, err
	}
	codes := map[int]string{}
	var ids []int
	// dxfs, the conditional formats, have numFmt and xf elements of their own
	inFmts, inXfs := false, false
	err = walkXML(body, func(t xml.StartElement) {
		id, _ := strconv.Atoi(attrOf(t, "numFmtId"))
		switch t.Name.Local {
		case "numFmts":
			inFmts = true
		case "numFmt":
			if inFmts {
				codes[id] = attrOf(t, "formatCode")
			}
		case "cellXfs":
			inXfs = true
		case "xf":
			if inXfs {
				ids = append(ids, id)
			}
		}
	}, func(n xml.Name) {
		switch n.Local {
		case "numFmts":
			inFmts = false
		case "cellXfs":
			inXfs = false
		}
	}, nil)
	if err != nil {
		return nil, err
	}
	kinds := make([]numberKind, len(ids))
	byID := map[int]numberKind{} // a format is looked at once, however many styles use it
	for i, id := range ids {
		kind, ok := byID[id]
		if !ok {
			if code, own := codes[id]; own {
				kind = formatKind(code)
			} else {
				kind = builtInKind(id)
			}
			byID[id] = kind
		}
		kinds[i] = kind
	}
	return kinds, nil
}

func builtInKind(id int) numberKind {
	switch {
	case id == 46:
		return durationNumber
	case id >= 14 && id <= 22, id >= 27 && id <= 36, id == 45, id == 47, id >= 50 && id <= 58:
		return dateNumber
	}
	return plainNumber
}

// formatKind reads the first section of a number format, without what it only prints.
func formatKind(code string) numberKind {
	kind := plainNumber
	for i := 0; i < len(code); i++ {
		switch c := code[i]; c {
		case ';':
			return kind
		case '\\', '_', '*':
			i++
		case '"':
			end := strings.IndexByte(code[i+1:], '"')
			if end < 0 {
				return kind
			}
			i += end + 1
		case '[':
			end := strings.IndexByte(code[i+1:], ']')
			if end < 0 {
				return kind
			}
			if in := strings.ToLower(code[i+1 : i+1+end]); in != "" && strings.ContainsRune("hms", rune(in[0])) &&
				strings.Trim(in, in[:1]) == "" {
				return durationNumber
			}
			i += end + 1
		default:
			if strings.IndexByte("ymdhsYMDHS", c) >= 0 {
				kind = dateNumber
			}
		}
	}
	return kind
}

// sheetCell is the c element being read.
type sheetCell struct {
	kind, style string
	value       strings.Builder
	inline      stringItem
	inV, inIs   bool
}

// sheetRow holds the cells with text of one row, each in its column.
type sheetRow struct {
	cells []string
	size  int // bytes of the cells' text
}

func (r *sheetRow) set(column int, text string) {
	for len(r.cells) < column {
		r.cells = append(r.cells, "")
	}
	r.size += len(text) - len(r.cells[column-1])
	r.cells[column-1] = text
}

func (w *workbook) sheet(name string, body []byte) error {
	var (
		row    sheetRow
		cell   *sheetCell
		column int
		headed bool
		failed error
	)
	start := func(t xml.StartElement) {
		if failed != nil || w.cut {
			return
		}
		switch t.Name.Local {
		case "row":
			row, column = sheetRow{}, 0
		case "c":
			if ref := attrOf(t, "r"); ref != "" {
				column = columnOf(ref, column)
			} else {
				column++
			}
			if column > maxColumn {
				failed = ErrUnreadable
				return
			}
			cell = &sheetCell{kind: attrOf(t, "t"), style: attrOf(t, "s")}
		case "v":
			if cell != nil {
				cell.inV = true
			}
		case "is":
			if cell != nil {
				cell.inIs = true
			}
		default:
			if cell != nil && cell.inIs {
				cell.inline.start(t.Name.Local)
			}
		}
	}
	end := func(n xml.Name) {
		if failed != nil || w.cut {
			// the rows before the cut are written by the last row's end, below
			return
		}
		switch n.Local {
		case "v":
			if cell != nil {
				cell.inV = false
			}
		case "is":
			if cell != nil {
				cell.inIs = false
			}
		case "c":
			if cell == nil {
				return
			}
			text := w.cellText(cell)
			cell = nil
			if text == "" {
				return
			}
			if w.cells == maxCells {
				w.cut = true
				failed = w.write(name, &headed, row)
				return
			}
			w.cells++
			row.set(column, text)
			if w.text.Len()+row.size+len(row.cells) > maxTextBytes {
				failed = ErrTooMuchText
			}
		case "row":
			failed = w.write(name, &headed, row)
			row = sheetRow{}
		default:
			if cell != nil && cell.inIs {
				cell.inline.end(n.Local)
			}
		}
	}
	chars := func(b []byte) {
		switch {
		case cell == nil || failed != nil || w.cut:
		case cell.inV:
			cell.value.Write(b)
		case cell.inIs:
			cell.inline.chars(b)
		}
	}
	if err := walkXML(body, start, end, chars); err != nil {
		return err
	}
	return failed
}

// write adds a row's line, under the sheet's name the first time.
func (w *workbook) write(name string, headed *bool, row sheetRow) error {
	if len(row.cells) == 0 {
		return nil
	}
	before := ""
	switch {
	case !*headed && w.text.Len() > 0:
		before = "\n\n## " + name + "\n"
	case !*headed:
		before = "## " + name + "\n"
	default:
		before = "\n"
	}
	if w.text.Len()+len(before)+row.size+len(row.cells)-1 > maxTextBytes {
		return ErrTooMuchText
	}
	*headed = true
	w.text.WriteString(before)
	w.text.WriteString(strings.Join(row.cells, "\t"))
	return nil
}

// columnOf is the column of a reference like C5, counted from 1; the one after previous when it has no letters.
func columnOf(ref string, previous int) int {
	column := 0
	for _, c := range strings.ToUpper(ref) {
		if c < 'A' || c > 'Z' {
			break
		}
		column = column*26 + int(c-'A') + 1
		if column > maxColumn {
			return column
		}
	}
	if column == 0 {
		return previous + 1
	}
	return column
}

func (w *workbook) cellText(c *sheetCell) string {
	value := c.value.String()
	switch c.kind {
	case "s":
		i, err := strconv.Atoi(strings.TrimSpace(value))
		if err != nil || i < 0 || i >= len(w.strings) {
			return ""
		}
		return w.strings[i]
	case "inlineStr":
		return oneLine(c.inline.text.String())
	case "str", "e":
		return oneLine(value)
	case "b":
		switch strings.TrimSpace(value) {
		case "1", "true":
			return "TRUE"
		case "0", "false":
			return "FALSE"
		}
		return oneLine(value)
	}
	f, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return oneLine(value)
	}
	kind := plainNumber
	s, err := strconv.Atoi(c.style)
	if c.style == "" {
		s, err = 0, nil
	}
	if err == nil && s >= 0 && s < len(w.styles) {
		kind = w.styles[s]
	}
	if kind == plainNumber || f < 0 || f > maxDay {
		return formatNumber(f)
	}
	seconds := int64(math.Round(f * 86400))
	if kind == durationNumber {
		return fmt.Sprintf("%d:%02d:%02d", seconds/3600, seconds/60%60, seconds%60)
	}
	return w.formatDate(seconds)
}

// formatDate writes a day number, given in seconds: the date, the time of day, or both.
func (w *workbook) formatDate(seconds int64) string {
	days, rest := seconds/86400, seconds%86400
	clock := fmt.Sprintf("%02d:%02d", rest/3600, rest/60%60)
	if rest%60 != 0 {
		clock += fmt.Sprintf(":%02d", rest%60)
	}
	if days == 0 {
		return clock
	}
	first := time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)
	if w.date1904 {
		first = time.Date(1904, 1, 1, 0, 0, 0, 0, time.UTC)
	}
	date := first.AddDate(0, 0, int(days)).Format("2006-01-02")
	if rest == 0 {
		return date
	}
	return date + " " + clock
}

// formatNumber writes a number as Excel holds it: at most 15 significant digits.
func formatNumber(f float64) string {
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(f, 'e', 14, 64), 64)
	if err != nil { // the largest numbers round up out of range
		rounded = f
	}
	switch size := math.Abs(rounded); {
	case rounded == 0:
		return "0"
	case size < 1e-5 || size >= 1e15:
		return strconv.FormatFloat(rounded, 'e', -1, 64)
	}
	return strconv.FormatFloat(rounded, 'f', -1, 64)
}
