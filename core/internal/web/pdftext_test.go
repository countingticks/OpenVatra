package web

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"
)

// fillerText is long enough for a file to count as text. The helpers put it on the last line of a page.
var fillerText = strings.Repeat("ten letter ", 12) + "end"

var filler = "\nBT /F1 10 Tf 1 0 0 1 0 -900 Tm (" + fillerText + ") Tj ET"

func stream(dict, s string) string {
	return fmt.Sprintf("<</Length %d%s>>stream\n%s\nendstream", len(s), dict, s)
}

// onePage has the page's content in object 4; the objects in more follow from 5 on. F1 is a font without widths,
// whose letters are half as wide as they are high.
func onePage(resources, content string, more ...string) []byte {
	return pdf(append([]string{
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]>>",
		"<</Type/Page/Contents 4 0 R/Resources<</Font<</F1<</Subtype/Type1>>/F2 5 0 R>>" + resources + ">>>>",
		stream("", content+filler),
	}, more...)...)
}

const f1 = "/Resources<</Font<</F1<</Subtype/Type1>>>>>>"

const twoByteText = "BT /F2 10 Tf 0 700 Td <0001000200100011001200200021> Tj ET BT /F1 10 Tf 0 600 Td (seen) Tj ET"

const wideFont = "<</Subtype/Type0/Encoding/Identity-H/DescendantFonts[<</DW 500/W[1[400 600]16 18 700]>>]"

const unicodeMap = `1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0001> <0041> <0002> <00660069> endbfchar
2 beginbfrange <0010> <0012> <0062> <0020> <0021> [<0219> <D83DDE00>] endbfrange`

// pdfTexts are files with their text, without the filler. The fuzz test starts from them.
var pdfTexts = []struct {
	name string
	file []byte
	want []string
}{
	{"two pages with words, spaces and lines", pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R 4 0 R]"+f1+">>",
		"<</Type/Page/Contents 5 0 R>>",
		"<</Type/Page/Contents 6 0 R>>",
		stream("", "BT /F1 10 Tf 100 700 Td (Hello) Tj 30 0 Td (world) Tj 0 -12 Td [(spl) -50 (it) -300 (apart)] TJ "+
			"12 TL T* (third) Tj (fourth) ' 1 0 (a  b ) \" ET"+filler),
		packedStream("", "q 2 0 0 2 0 0 cm BT /F1 5 Tf 1 0 0 1 9 300 Tm (Se) Tj 5 0 Td (cond) Tj ET Q "+
			"BT /F1 10 Tf 0 1 -1 0 50 50 Tm (turned) Tj 0 -40 TD (text) Tj ET"+filler),
	), []string{"Hello world\nsplit apart\nthird\nfourth\na b", "Second\nturned\ntext"}},
	{"a character map", onePage("", twoByteText, wideFont+"/ToUnicode 6 0 R>>", stream("", unicodeMap)),
		[]string{"Afibcdș😀\nseen"}},
	{"a font without its character map", onePage("", twoByteText, wideFont+">>"), []string{"seen"}},
	{"names of letters", onePage("", "BT /F2 10 Tf (\\001\\002\\003xA\\223) Tj ET",
		"<</Subtype/Type1/FirstChar 1/Widths[500 500 500]/Encoding<</Differences[1/scommaaccent/uni021B/fi 120/y]>>>>"),
		[]string{"șțfiyA“"}},
	{"operands split between two streams", pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]"+f1+">>",
		"<</Type/Page/Contents[4 0 R 5 0 R]>>",
		stream("", "BT /F1 10 Tf 0 700 Td (one) Tj 50"),
		stream("", "0 Td (two) Tj ET"+filler),
	), []string{"one two"}},
	{"a form with its own font and matrix", onePage("/XObject<</X 6 0 R>>",
		"BT /F1 10 Tf 0 700 Td (before) Tj ET q /X Do Q BT /F1 10 Tf 0 500 Td (after) Tj ET",
		"<<>>",
		stream("/Subtype/Form/Matrix[1 0 0 1 30 100]/Resources<</Font<</F1 7 0 R>>>>",
			"BT /F1 10 Tf 2 600 Td (x) Tj ET"),
		"<</Subtype/Type1/Encoding<</Differences[120/Abreve]>>>>",
	), []string{"before Ă\nafter"}},
	{"a form that draws itself", onePage("/XObject<</X 6 0 R>>", "/X Do", "<<>>",
		stream("/Subtype/Form", "BT /F1 10 Tf 0 700 Td (me) Tj ET 1 0 0 1 0 -20 cm /X Do")),
		[]string{strings.TrimSpace(strings.Repeat("me\n", pdfForms))}},
	{"an inline image", onePage("", "BT /F1 10 Tf 0 700 Td (before) Tj ET BI /W 9 /H 9 ID xEI EIx (text) Tj\nEI "+
		"BT /F1 10 Tf 0 600 Td (after) Tj ET"), []string{"before\nafter"}},
	{"kids in a circle", pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids 5 0 R"+f1+">>",
		"<</Type/Page/Contents 4 0 R>>",
		stream("", "BT /F1 10 Tf (page) Tj ET"+filler),
		"[2 0 R 3 0 R<</Kids 5 0 R>><</Kids[2 0 R]>>3 0 R]",
	), []string{"page"}},
	{"a file saved again", append(onePage("", "BT /F1 10 Tf (old words) Tj ET"), pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]"+f1+">>",
		"<</Type/Page/Contents 4 0 R>>",
		stream("", "BT /F1 10 Tf (new words) Tj ET"+filler),
	)...), []string{"new words"}},
	{"more operands than fit", onePage("", "BT /F1 10 Tf "+strings.Repeat("1 ", 500)+"(kept) Tj ET"), []string{"kept"}},
	{"characters nobody can read", onePage("", "BT /F2 10 Tf (abc) Tj ET",
		"<</Subtype/Type1/ToUnicode 6 0 R>>", stream("", "3 beginbfchar <61> <0007> <62> <D800> <63> <0063> endbfchar")),
		[]string{"c"}},
}

func TestPDFText(t *testing.T) {
	for _, tt := range pdfTexts {
		t.Run(tt.name, func(t *testing.T) {
			got, err := PDFText(t.Context(), tt.file)
			if err != nil {
				t.Fatalf("PDFText: %v", err)
			}
			want := make([]string, len(tt.want))
			for i, w := range tt.want {
				want[i] = w + "\n" + fillerText
			}
			if !slices.Equal(got, want) {
				t.Errorf("got  %q\nwant %q", got, want)
			}
		})
	}
}

func manyPages(n int) []byte {
	return pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids["+strings.Repeat("<</Contents 3 0 R>>", n)+"]"+f1+">>",
		stream("", filler),
	)
}

func TestPDFTextStopsAtPages(t *testing.T) {
	pages, err := PDFText(t.Context(), manyPages(pdfPages+1))
	if err != nil || len(pages) != pdfPages {
		t.Fatalf("%d pages, %v, want %d", len(pages), err, pdfPages)
	}
	if last := pages[pdfPages-1]; last != fillerText {
		t.Errorf("last page = %q", last)
	}
}

func TestPDFTextStopsAtLimits(t *testing.T) {
	many := strings.Repeat("(1234567890) Tj ", 60_000)
	tests := []struct{ name, content string }{
		{"text", "BT /F1 10 Tf " + many},
		{"operators", "BT /F1 10 Tf (" + fillerText + ") Tj " + strings.Repeat("n ", 3_000_000)},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			pages, err := PDFText(t.Context(), pdf(
				"<</Type/Catalog/Pages 2 0 R>>",
				"<</Type/Pages/Kids["+strings.Repeat("<</Contents 3 0 R>>", 10)+"]"+f1+">>",
				stream("", tt.content),
			))
			size := len(strings.Join(pages, ""))
			if err != nil || len(pages) != 7 || size > pdfText {
				t.Errorf("%d pages with %d bytes, %v, want 7", len(pages), size, err)
			}
		})
	}
}

// hugeRanges has ranges far beyond any code. W's first one is still the width of the codes in it.
var hugeRanges = onePage("", "BT /F2 10 Tf 0 700 Td <00410042> Tj ET",
	"<</Subtype/Type0/ToUnicode 6 0 R/DescendantFonts[<</W[0 1e18 500 -5 1e300 1 1e18[1 2]]>>]>>",
	stream("", "1 beginbfrange <0000> <FFFFFFFF> <0000> endbfrange"))

func TestPDFTextHugeRanges(t *testing.T) {
	start := time.Now()
	pages, err := PDFText(t.Context(), hugeRanges)
	if took := time.Since(start); took > time.Second {
		t.Errorf("took %v", took)
	}
	if want := []string{"AB\n" + fillerText}; err != nil || !slices.Equal(pages, want) {
		t.Errorf("got %q, %v, want %q", pages, err, want)
	}
}

func TestPDFTextUnreadable(t *testing.T) {
	image := pdf(
		"<</Type/Catalog/Pages 2 0 R>>",
		"<</Type/Pages/Kids[3 0 R]>>",
		"<</Type/Page/Contents 4 0 R/Resources<</XObject<</I 5 0 R>>>>>>",
		stream("", "q 600 0 0 800 0 0 cm /I Do Q"),
		stream("/Subtype/Image", "(some bytes) Tj"),
	)
	tests := []struct {
		name string
		file []byte
	}{
		{"a page of images only", image},
		{"empty", nil},
		{"a header alone", []byte("%PDF-1.4")},
		{"an HTML page", []byte("<!doctype html><title>Not found</title><p>" + fillerText + "</p>")},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if pages, err := PDFText(t.Context(), tt.file); !errors.Is(err, ErrPDF) || pages != nil {
				t.Errorf("got %q, %v, want ErrPDF", pages, err)
			}
		})
	}
}

func TestPDFTextCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if pages, err := PDFText(ctx, pdfTexts[0].file); !errors.Is(err, context.Canceled) || pages != nil {
		t.Errorf("got %q, %v, want context.Canceled", pages, err)
	}
}

func TestPDFTextWaitsForItsTurn(t *testing.T) {
	for range cap(pdfTurns) {
		pdfTurns <- struct{}{}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	_, err := PDFText(ctx, pdfTexts[0].file)
	for range cap(pdfTurns) {
		<-pdfTurns
	}
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("with two files being read: %v, want the context's error", err)
	}
	if _, err := PDFText(t.Context(), pdfTexts[0].file); err != nil {
		t.Errorf("after them: %v", err)
	}
}
