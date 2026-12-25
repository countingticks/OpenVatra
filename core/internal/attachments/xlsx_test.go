package attachments

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

const relsNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

type testSheet struct {
	name, rows string
	kind       string // the relation's type, worksheet if empty
	attrs      string // of the sheet element
}

// workbookFiles are the parts of a workbook. The sheets' files are numbered from the last one to the first.
func workbookFiles(sheets ...testSheet) map[string]string {
	var list, rels strings.Builder
	files := map[string]string{}
	for i, s := range sheets {
		n := len(sheets) - i
		kind := s.kind
		if kind == "" {
			kind = "worksheet"
		}
		fmt.Fprintf(&list, `<sheet name="%s" sheetId="%d" r:id="rId%d" %s/>`, s.name, i+1, n, s.attrs)
		fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="%s/%s" Target="worksheets/sheet%d.xml"/>`, n, relsNS, kind, n)
		files[fmt.Sprintf("xl/worksheets/sheet%d.xml", n)] = `<worksheet><sheetData>` + s.rows + `</sheetData></worksheet>`
	}
	files["xl/workbook.xml"] = `<workbook xmlns:r="` + relsNS + `"><sheets>` + list.String() + `</sheets></workbook>`
	files["xl/_rels/workbook.xml.rels"] = `<Relationships>` + rels.String() + `</Relationships>`
	return files
}

func xlsx(t *testing.T, sheets ...testSheet) []byte {
	t.Helper()
	return zipOf(t, workbookFiles(sheets...))
}

func inline(ref, text string) string {
	return `<c r="` + ref + `" t="inlineStr"><is><t xml:space="preserve">` + text + `</t></is></c>`
}

func number(value string) string { return `<c><v>` + value + `</v></c>` }

func wantText(t *testing.T, data []byte, want string) {
	t.Helper()
	got, err := Extract("book.XLSX", data, "")
	if want := (Extracted{Kind: "text", Mime: mimeXlsx, Text: want}); err != nil || got != want {
		t.Fatalf("Extract = %+v, %v; want %+v", got, err, want)
	}
}

func TestExtractExcelSheetsInTheWorkbooksOrder(t *testing.T) {
	wantText(t, xlsx(t,
		testSheet{name: "First", rows: `<row>` + inline("A1", "one") + `</row>`},
		testSheet{name: "Second", rows: `<row>` + inline("A1", "two") + `</row>`},
	), "## First\none\n\n## Second\ntwo")
}

func TestExtractExcelKeepsGapsBetweenCellsOnly(t *testing.T) {
	wantText(t, xlsx(t,
		testSheet{name: "Data", rows: `<row r="1">` + inline("B1", "b") + inline("D1", "d") + `<c r="E1"/></row>` +
			`<row r="2"><c r="A2"/></row><row r="3"/><row r="4">` + number("1") + number("2") + `</row>`},
		testSheet{name: "Empty", rows: `<row><c r="A1" s="1"/></row>`},
	), "## Data\n\tb\t\td\n1\t2")
}

func TestExtractExcelCellTypes(t *testing.T) {
	files := workbookFiles(testSheet{name: "Types", rows: `<row>` +
		`<c t="s"><v>0</v></c>` +
		`<c t="inlineStr"><is><r><t>in</t></r><r><t>line</t></r><rPh><t>no</t></rPh></is></c>` +
		`<c t="str"><f>A1&amp;B1</f><v>formula</v></c>` +
		`<c t="e"><v>#DIV/0!</v></c>` +
		`<c t="b"><v>1</v></c><c t="b"><v>0</v></c>` +
		number("42") +
		`<c t="inlineStr"><is><t>two` + "\n\t " + `lines</t></is></c>` +
		`<c t="s"><v>9</v></c>` +
		number("7") +
		`</row>`})
	files["xl/sharedStrings.xml"] = `<sst><si><r><t>Sha</t></r><r><t>red</t></r><rPh sb="0" eb="1"><t>phonetic</t></rPh></si></sst>`
	wantText(t, zipOf(t, files), "## Types\nShared\tinline\tformula\t#DIV/0!\tTRUE\tFALSE\t42\ttwo lines\t\t7")
}

func TestExtractExcelNumbers(t *testing.T) {
	for value, want := range map[string]string{
		"0.30000000000000004": "0.3",
		"1234567":             "1234567",
		"1.5E3":               "1500",
		"0.00001":             "0.00001",
		"100000000000000":     "100000000000000",
		"1E15":                "1e+15",
		"0.000001":            "1e-06",
		"n/a":                 "n/a",
	} {
		t.Run(value, func(t *testing.T) {
			wantText(t, xlsx(t, testSheet{name: "S", rows: `<row>` + number(value) + `</row>`}), "## S\n"+want)
		})
	}
}

func TestExtractExcelDates(t *testing.T) {
	for name, tc := range map[string]struct {
		id          int
		code, value string
		date1904    bool
		want        string
	}{
		"a built-in date":           {id: 14, value: "45992", want: "2025-12-01"},
		"a date with a time":        {id: 22, value: "45992.5", want: "2025-12-01 12:00"},
		"with seconds":              {id: 22, value: "45992.500058", want: "2025-12-01 12:00:05"},
		"from 1904":                 {id: 14, value: "44530", date1904: true, want: "2025-12-01"},
		"a time only":               {id: 20, value: "0.5", want: "12:00"},
		"a built-in duration":       {id: 46, value: "1.5", want: "36:00:00"},
		"an own duration":           {id: 164, code: "[h]:mm", value: "1.5", want: "36:00:00"},
		"an own date":               {id: 164, code: `yyyy\-mm`, value: "45992", want: "2025-12-01"},
		"a unit in quotes":          {id: 164, code: `0 "days"`, value: "45992", want: "45992"},
		"a colour":                  {id: 164, code: "[Red]0.00", value: "45992", want: "45992"},
		"a date in a later section": {id: 164, code: "0;yyyy", value: "45992", want: "45992"},
		"negative":                  {id: 14, value: "-1", want: "-1"},
		"past the year 9999":        {id: 14, value: "2958466", want: "2958466"},
	} {
		t.Run(name, func(t *testing.T) {
			files := workbookFiles(testSheet{name: "S", rows: `<row><c s="1"><v>` + tc.value + `</v></c></row>`})
			formats := ""
			if tc.code != "" {
				formats = fmt.Sprintf(`<numFmts><numFmt numFmtId="%d" formatCode="%s"/></numFmts>`,
					tc.id, strings.ReplaceAll(tc.code, `"`, "&quot;"))
			}
			files["xl/styles.xml"] = fmt.Sprintf(`<styleSheet>%s<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs>`+
				`<cellXfs><xf numFmtId="0"/><xf numFmtId="%d"/></cellXfs></styleSheet>`, formats, tc.id)
			if tc.date1904 {
				files["xl/workbook.xml"] = strings.Replace(files["xl/workbook.xml"], "<sheets>",
					`<workbookPr date1904="1"/><sheets>`, 1)
			}
			wantText(t, zipOf(t, files), "## S\n"+tc.want)
		})
	}
}

func TestExtractExcelIgnoresConditionalFormats(t *testing.T) {
	files := workbookFiles(testSheet{name: "S", rows: `<row><c s="0"><v>45992</v></c></row>`})
	files["xl/styles.xml"] = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0.00"/></numFmts>` +
		`<cellXfs><xf numFmtId="164"/></cellXfs>` +
		`<dxfs><dxf><numFmt numFmtId="164" formatCode="yyyy"/></dxf></dxfs></styleSheet>`
	wantText(t, zipOf(t, files), "## S\n45992")
}

func TestExtractExcelSkipsChartSheetsAndReadsHiddenOnes(t *testing.T) {
	wantText(t, xlsx(t,
		testSheet{name: "Chart", kind: "chartsheet", rows: `<row>` + inline("A1", "no") + `</row>`},
		testSheet{name: "Hidden", attrs: `state="hidden"`, rows: `<row>` + inline("A1", "yes") + `</row>`},
	), "## Hidden\nyes")
}

func TestExtractExcelStopsAfterTheCellLimit(t *testing.T) {
	rows := strings.Repeat(`<row>`+strings.Repeat(number("1"), 100)+`</row>`, maxCells/100) +
		`<row>` + inline("A1001", "one too many") + `</row>`
	got, err := Extract("book.xlsx", xlsx(t, testSheet{name: "S", rows: rows}), "")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(got.Text, "one too many") {
		t.Error("the cell past the limit was read")
	}
	if !strings.HasSuffix(got.Text, "1\t1\n\n(Only the first 100,000 cells were read.)") {
		t.Errorf("text ends with %q", got.Text[len(got.Text)-80:])
	}
	if n := strings.Count(got.Text, "1\t") + maxCells/100; n != maxCells {
		t.Errorf("cells = %d", n)
	}
}

func TestExtractExcelRefuses(t *testing.T) {
	// one long string shared by many cells
	repeated := workbookFiles(testSheet{name: "S", rows: `<row>` + strings.Repeat(`<c t="s"><v>0</v></c>`, 500) + `</row>`})
	repeated["xl/sharedStrings.xml"] = `<sst><si><t>` + strings.Repeat("a", 10_000) + `</t></si></sst>`
	// two parts, each under the limit
	half := strings.Repeat(" ", maxUnpacked/2+1)
	large := workbookFiles(testSheet{name: "A", rows: half}, testSheet{name: "B", rows: half})

	for name, tc := range map[string]struct {
		data []byte
		want error
	}{
		"too much text":     {zipOf(t, repeated), ErrTooMuchText},
		"too much unpacked": {zipOf(t, large), ErrTooLarge},
		"not a zip":         {[]byte("plain text"), ErrUnreadable},
		"no workbook":       {zipOf(t, map[string]string{"xl/other.xml": "<a/>"}), ErrUnreadable},
		"broken XML":        {xlsx(t, testSheet{name: "S", rows: `<row><c>`}), ErrUnreadable},
		"a column past XFD": {xlsx(t, testSheet{name: "S", rows: `<row>` + inline("XFE1", "x") + `</row>`}), ErrUnreadable},
		"only empty sheets": {xlsx(t, testSheet{name: "S"}, testSheet{name: "T", rows: `<row/>`}), ErrEmpty},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := Extract("book.xlsx", tc.data, ""); !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
		})
	}
}
