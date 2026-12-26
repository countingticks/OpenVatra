package web

import (
	"bytes"
	"compress/zlib"
	"context"
	"errors"
	"fmt"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

// pdf writes a file with the objects numbered from 1; the first is the catalog.
func pdf(objects ...string) []byte {
	var b strings.Builder
	b.WriteString("%PDF-1.7\n")
	for i, o := range objects {
		fmt.Fprintf(&b, "%d 0 obj\n%s\nendobj\n", i+1, o)
	}
	b.WriteString("trailer\n<</Root 1 0 R>>\n%%EOF\n")
	return []byte(b.String())
}

func flate(s string) string {
	var b bytes.Buffer
	z := zlib.NewWriter(&b)
	z.Write([]byte(s))
	z.Close()
	return b.String()
}

// packedStream is a stream with the right Length and, of the dictionary, what the test adds.
func packedStream(dict, s string) string {
	z := flate(s)
	return fmt.Sprintf("<</Length %d/Filter/FlateDecode%s>>stream\n%s\nendstream", len(z), dict, z)
}

func objStm(objects string, ids ...int) string {
	var head strings.Builder
	for _, id := range ids {
		fmt.Fprintf(&head, "%d 0 ", id)
	}
	return packedStream(fmt.Sprintf("/Type/ObjStm/N %d/First %d", len(ids), head.Len()), head.String()+objects)
}

func mustOpen(t *testing.T, file []byte) *pdfFile {
	t.Helper()
	f, err := openPDF(t.Context(), file)
	if err != nil {
		t.Fatalf("openPDF: %v", err)
	}
	return f
}

func TestPDFValues(t *testing.T) {
	tests := []struct {
		name, in string
		want     any
	}{
		{"nested brackets", `(a(b(c))d)`, []byte("a(b(c))d")},
		{"escaped brackets", `(a\)b\(c\\)`, []byte(`a)b(c\`)},
		{"escapes", `(\n\r\t\b\f\x)`, []byte("\n\r\t\b\fx")},
		{"octal codes", `(\101\7\0534\400)`, []byte("A\a+4\x00")},
		{"line ends", "(a\\\r\nb\\\nc\\\rd\r\ne\rf\ng)", []byte("abcd\ne\nf\ng")},
		{"hex", "<48 65\n6C6c6F>", []byte("Hello")},
		{"hex with an odd count", "<48657>", []byte("Hep")},
		{"name", "/A#20B#2FC#zz#", pdfName("A B/C#zz#")},
		{"comments", "% (no)\n[1 % 2 ]\r3]", []any{1.0, 3.0}},
		{"numbers", "[-1.5 +2 .5 1e999 -Inf]", []any{-1.5, 2.0, .5, nil, nil}},
		{"references", "[1 0 R 1e18 0 R -4 0 R]", []any{pdfRef(1), nil, nil}},
		{"dictionary", "<</B 2/A[<</C/D>>]/B 3>>", pdfDict{{"A", []any{pdfDict{{"C", pdfName("D")}}}}, {"B", 3.0}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			l := &pdfLexer{file: mustOpen(t, nil), b: []byte(tt.in), content: true}
			if got := l.value(); !reflect.DeepEqual(got, tt.want) {
				t.Errorf("got %q, want %q", got, tt.want)
			}
			if end := l.value(); end != pdfEnd {
				t.Errorf("after it: %v, want the end", end)
			}
		})
	}
}

func TestPDFStreamLength(t *testing.T) {
	for _, length := range []string{"5", "3", "99", "4 0 R", "1e300", "-1", "1e999", "/A"} {
		t.Run(length, func(t *testing.T) {
			f := mustOpen(t, pdf("<</Type/Catalog>>", "<</Length "+length+">>stream\r\nHello\nendstream", "/After", "5"))
			s, ok := f.get(pdfRef(2)).(*pdfStream)
			if !ok {
				t.Fatalf("object 2 is %T, want a stream", f.get(pdfRef(2)))
			}
			if got := strings.TrimSuffix(string(f.data(s)), "\n"); got != "Hello" {
				t.Errorf("data = %q, want Hello", got)
			}
			if f.get(pdfRef(3)) != pdfName("After") {
				t.Errorf("object 3 = %v, want After", f.get(pdfRef(3)))
			}
		})
	}
}

func TestPDFObjectInsideStream(t *testing.T) {
	f := mustOpen(t, pdf("<</Type/Catalog>>", "/Two", "<<>>stream\n2 0 obj /No endobj 9 0 obj /No endobj\nendstream"))
	if got := f.get(pdfRef(2)); got != pdfName("Two") {
		t.Errorf("object 2 = %v, want Two", got)
	}
	if got := f.get(pdfRef(9)); got != nil {
		t.Errorf("object 9 = %v, want none", got)
	}
}

func TestPDFNewestObject(t *testing.T) {
	early, direct, late := "10 0 obj "+objStm("/Early", 4)+" endobj\n", "4 0 obj /Direct endobj\n", "11 0 obj "+objStm("/Late", 4)+" endobj\n"
	tests := []struct {
		name, file string
		want       pdfName
	}{
		{"in a later stream", early + direct + late, "Late"},
		{"directly", early + late + direct, "Direct"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := mustOpen(t, []byte(tt.file)).get(pdfRef(4)); got != tt.want {
				t.Errorf("object 4 = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestPDFCatalog(t *testing.T) {
	two := "1 0 obj <</Type/Catalog/N/First>> endobj 2 0 obj <</Type/Catalog/N/Last>> endobj "
	xref := "3 0 obj <</Type/XRef/Root 1 0 R>>stream\n\nendstream endobj "
	tests := []struct {
		name, file string
		want       pdfName
	}{
		{"of the trailer", two + "trailer <</Root 1 0 R>>", "First"},
		{"of the last trailer with one", two + "trailer <</Root 2 0 R>> trailer <</Root 1 0 R>> trailer <</Size 3>>", "First"},
		{"of an XRef stream", two + xref, "First"},
		{"without any the last", two, "Last"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := mustOpen(t, []byte(tt.file))
			if got := f.dict(f.root).get("N"); got != tt.want {
				t.Errorf("catalog = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestPDFOverLimit(t *testing.T) {
	tests := []struct {
		name string
		file func() []byte
	}{
		{"encrypted by a trailer", func() []byte {
			return append(pdf("<</Type/Catalog>>"), "trailer <</Encrypt 9 0 R>> trailer <</Root 1 0 R>>"...)
		}},
		{"encrypted by an XRef stream", func() []byte {
			return pdf("<</Type/Catalog>>", "<</Type/XRef/Encrypt<<>>>>stream\n\nendstream")
		}},
		{"objects", func() []byte { return pdf(make([]string, pdfObjects+1)...) }},
		{"values", func() []byte { return pdf("[" + strings.Repeat("1 ", pdfValues+1) + "]") }},
		{"names that are all different", func() []byte {
			b := []byte("[")
			for i := range pdfValues/2 + pdfInterns {
				b = strconv.AppendInt(append(b, "/n"...), int64(i), 36)
			}
			return pdf(string(b) + "]")
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if _, err := openPDF(t.Context(), tt.file()); !errors.Is(err, ErrPDF) {
				t.Errorf("err = %v, want ErrPDF", err)
			}
		})
	}
}

func TestPDFInflateLimit(t *testing.T) {
	f := mustOpen(t, pdf("<</Type/Catalog>>", packedStream("", strings.Repeat(" ", 65<<20))))
	f.data(f.get(pdfRef(2)).(*pdfStream))
	if !errors.Is(f.err, ErrPDF) || f.left != 0 {
		t.Errorf("err = %v with %d bytes left, want ErrPDF and 0", f.err, f.left)
	}
}

func TestPDFFilters(t *testing.T) {
	z := flate("Hello")
	tests := []struct{ name, dict, raw, want string }{
		{"several", "/Filter[/FlateDecode/Fl]", flate(z), "Hello"},
		{"breaks off", "/Filter/Fl", z[:len(z)-4], "Hello"},
		{"another", "/Filter[/ASCIIHexDecode/Fl]", z, ""},
		{"predictor", "/Filter/Fl/DecodeParms<</Predictor 12>>", z, ""},
		{"no predictor", "/Filter/Fl/DecodeParms[<</Predictor 1>>]", z, "Hello"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			object := fmt.Sprintf("<</Length %d%s>>stream\n%s\nendstream", len(tt.raw), tt.dict, tt.raw)
			f := mustOpen(t, pdf("<</Type/Catalog>>", object))
			if got := string(f.data(f.get(pdfRef(2)).(*pdfStream))); got != tt.want || f.err != nil {
				t.Errorf("data = %q, %v, want %q", got, f.err, tt.want)
			}
		})
	}
}

func TestPDFNesting(t *testing.T) {
	deep := strings.Repeat("[", 10_000) + strings.Repeat("]", 10_000)
	f := mustOpen(t, pdf("<</Type/Catalog/Deep "+deep+"/After 1>>", "2 0 R", strings.Repeat("[", 10_000), "/Next"))
	if got := f.dict(f.root).get("After"); got != 1.0 {
		t.Errorf("after the lists: %v, want 1", got)
	}
	if got := f.get(pdfRef(2)); got != nil {
		t.Errorf("a reference to itself = %v, want nil", got)
	}
	if got := f.get(pdfRef(4)); got != pdfName("Next") {
		t.Errorf("after lists without an end: %v, want Next", got)
	}
}

func TestPDFContextEnds(t *testing.T) {
	file := bytes.Repeat([]byte("1 0 obj ("), 5<<20/9)
	ctx, cancel := context.WithTimeout(t.Context(), 200*time.Millisecond)
	defer cancel()
	start := time.Now()
	_, err := openPDF(ctx, file)
	if took := time.Since(start); !errors.Is(err, context.DeadlineExceeded) || took > time.Second {
		t.Errorf("err = %v after %v, want the context's within 1 s", err, took)
	}
}
