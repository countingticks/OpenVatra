package web

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"
	"time"
	"unicode/utf8"
)

// FuzzPDFText calls readPDF, not PDFText, which would hide a panic.
func FuzzPDFText(f *testing.F) {
	for _, t := range pdfTexts {
		f.Add(t.file)
	}
	catalog := "<</Type/Catalog/Pages 2 0 R>>"
	deep := strings.Repeat("[", 1000)
	for _, file := range [][]byte{
		nil,
		[]byte("%PDF-1.4"),
		[]byte("<!doctype html><title>Not found</title>"),
		hugeRanges,
		manyPages(pdfPages + 1),
		pdf(catalog, "2 0 R"),
		pdf(catalog, "<</Kids "+deep+strings.Repeat("]", 1000)+">>", deep),
		pdf(catalog, "<</Type/XRef/Encrypt 3 0 R>>stream\n\nendstream"),
		bytes.Repeat([]byte("1 0 obj ("), 1000),
		[]byte("1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj 9 0 obj " +
			objStm("<</Kids[3 0 R]>> <</Contents 4 0 R>>", 2, 3) + " endobj 4 0 obj " + stream("", filler) +
			" endobj trailer <</Root 1 0 R>>"),
		// The same without packing, which lets the fuzzer reach the numbers inside.
		pdf(catalog, "<<>>", "<</Type/ObjStm/N 2/First 8>>stream\n2 0 4 9 <</Kids 4 0 R>>[2 0 R]\nendstream"),
		pdf(catalog, "<</Type/ObjStm/N -1/First 1e300>>stream\n1e18 -1\nendstream", "<</Length 1e300>>stream\nendstream"),
		onePage("", strings.Repeat("q ", pdfStates+1)+strings.Repeat("Q ", pdfStates+2)+"BI ID EI"),
		onePage("", "BT /F2 1e300 Tf 1e300 1e300 Td -1e300 Tz [(a) 1e300 (b) -1e300 (c)] TJ ET",
			"<</Subtype/Type3/FontMatrix[1e300 0 0 1e300 0 0]/FirstChar -1/Widths[1e300]/Encoding<</Differences[1e18/a -1/b 255/c/d]>>>>"),
		onePage("/XObject<</X 6 0 R>>", "/X Do", "<<>>",
			stream("/Subtype/Form/Matrix[0 0 0 0 0 0]", "BT /F1 10 Tf (me) Tj /X Do /X Do")),
		onePage("", "BT /F2 10 Tf <0000FFFF> Tj ET",
			"<</Subtype/Type0/ToUnicode 6 0 R/DescendantFonts 5 0 R/W[65535[1 2]65535 1 1]>>",
			stream("", "3 beginbfrange <FFFF> <FFFF> [<41> <42>] <0000> <FFFF> <D7FF> <> <01> <> endbfrange")),
	} {
		f.Add(file)
	}
	f.Fuzz(func(t *testing.T, file []byte) {
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		defer cancel()
		start := time.Now()
		pages, err := readPDF(ctx, file)
		if took := time.Since(start); took > 3*time.Second {
			t.Errorf("took %v", took)
		}
		if err != nil {
			if pages != nil || !errors.Is(err, ErrPDF) && !errors.Is(err, context.DeadlineExceeded) {
				t.Errorf("%d pages with the error %v", len(pages), err)
			}
			return
		}
		size := 0
		for _, p := range pages {
			size += len(p)
			if !utf8.ValidString(p) {
				t.Errorf("not UTF-8: %q", p)
			}
		}
		if len(pages) > pdfPages || size > pdfText {
			t.Errorf("%d pages with %d bytes", len(pages), size)
		}
	})
}
