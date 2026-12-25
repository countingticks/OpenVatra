package main

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

// fakeReader reads each page as the text under its own bytes, says of it what pages has, and records the languages it
// was given.
type fakeReader struct {
	language  string            // of the answer
	languages map[string]string // of an answer whose first page this is, in place of language
	texts     map[string]string
	pages     map[string]ocr.Page
	err       error
	asked     []string
}

func (f *fakeReader) Read(_ context.Context, pages [][]byte, language string) (ocr.Result, error) {
	f.asked = append(f.asked, language)
	if f.err != nil {
		return ocr.Result{}, f.err
	}
	result := ocr.Result{Language: f.language}
	if language, ok := f.languages[string(pages[0])]; ok {
		result.Language = language
	}
	for _, page := range pages {
		result.Texts = append(result.Texts, f.texts[string(page)])
		result.Pages = append(result.Pages, f.pages[string(page)])
	}
	return result, nil
}

func TestMerge(t *testing.T) {
	tests := map[string]struct {
		first, second, want string
		marks               int
		ok                  bool
	}{
		"equal texts": {"a b c d", "a  b\nc d", "a b c d", 0, true},
		"one word": {"a între b c d e f g", "a intre b c d e f g",
			"a [[între|intre]] b c d e f g", 1, true},
		"two neighbours in one mark": {"a b c d e f g h", "a x y d e f g h", "a [[b c|x y]] d e f g h", 1, true},
		"a word only the second has": {"a b c d", "a b de c d", "a b [[|de]] c d", 1, true},
		"one at the end":             {"a b\n", "a b de", "a b [[|de]]\n", 1, true},
		"line breaks stay":           {"a b c d\ne f g h\ni j", "a b c d e X g h i j", "a b c d\ne [[f|X]] g h\ni j", 1, true},
		"more than a quarter":        {"a b c d\ne f", "a x c y e f", "a b c d\ne f", 0, false},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			text, marks, ok := merge(tt.first, tt.second)
			if text != tt.want || marks != tt.marks || ok != tt.ok {
				t.Errorf("got %q, %d, %v, want %q, %d, %v", text, marks, ok, tt.want, tt.marks, tt.ok)
			}
		})
	}
}

// oneScan is a set with one Romanian scan of which there is no text.
func oneScan(t *testing.T) (dir string, pages []page) {
	t.Helper()
	dir = makeSet(t, map[string]string{"drawn/scans/ro/a.jpg": "page"})
	pages, err := loadSet(dir)
	if err != nil {
		t.Fatal(err)
	}
	return dir, pages
}

func TestDraftMarksOnlyWithTheRecogniserOfTheLanguage(t *testing.T) {
	const text = "unu doi trei patru cinci sase"
	tests := []struct {
		windows string
		header  string
		body    string
	}{
		{"ro-RO", headerMarked, "unu doi trei patru cinci [[sase|șase]]"},
		{"en-US", headerPlain, text},
		{"", headerPlain, text},
	}
	for _, tt := range tests {
		t.Run(tt.windows, func(t *testing.T) {
			dir, pages := oneScan(t)
			tesseract := tesseractReads(map[string]string{"page": text})
			windows := &fakeReader{language: tt.windows,
				texts: map[string]string{"page": "unu doi trei patru cinci șase"}}
			var log bytes.Buffer
			n, err := draft(t.Context(), pages, tesseract, windows, &log)
			if err != nil || n != 1 {
				t.Fatalf("n = %d, err = %v", n, err)
			}
			got, err := os.ReadFile(filepath.Join(dir, "scans/ro/a.txt"))
			if err != nil {
				t.Fatal(err)
			}
			if want := tt.header + "\n\n" + tt.body + "\n"; string(got) != want {
				t.Errorf("got %q, want %q", got, want)
			}
			if tesseract.asked[0] != "ron" || windows.asked[0] != "" {
				t.Errorf("asked %q and %q, want ron and none", tesseract.asked, windows.asked)
			}
		})
	}
}

func TestDraftKeepsATextThatIsThere(t *testing.T) {
	for name, content := range map[string]string{"with text": "my text", "empty": ""} {
		t.Run(name, func(t *testing.T) {
			dir := makeSet(t, map[string]string{"drawn/scans/ro/a.jpg": "page", "scans/ro/a.txt": content})
			pages, err := loadSet(dir)
			if err != nil {
				t.Fatal(err)
			}
			fake := tesseractReads(map[string]string{"page": "other"})
			n, err := draft(t.Context(), pages, fake, fake, &bytes.Buffer{})
			got, readErr := os.ReadFile(filepath.Join(dir, "scans/ro/a.txt"))
			if err != nil || readErr != nil || n != 0 || string(got) != content {
				t.Errorf("n %d, err %v %v, file %q", n, err, readErr, got)
			}
		})
	}
}

func TestDraftCountsOnlyOnceItIsCorrected(t *testing.T) {
	dir, pages := oneScan(t)
	tesseract := tesseractReads(map[string]string{"page": "unu doi trei patru cinci\nsase"})
	windows := &fakeReader{language: "ro", texts: map[string]string{"page": "unu doi trei patru cinci șase"}}
	var log bytes.Buffer
	if _, err := draft(t.Context(), pages, tesseract, windows, &log); err != nil {
		t.Fatal(err)
	}
	after, err := loadSet(dir)
	if err != nil {
		t.Fatal(err)
	}
	if after[0].problem == "" || after[0].truth != "" {
		t.Errorf("problem %q truth %q, want a problem", after[0].problem, after[0].truth)
	}
	for _, word := range []string{"unu", "trei", "sase", "șase"} {
		if strings.Contains(log.String(), word) {
			t.Errorf("the log has %q: %s", word, log.String())
		}
	}

	file := filepath.Join(dir, "scans/ro/a.txt")
	data, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	_, body, _ := strings.Cut(string(data), "\n")
	body = strings.Replace(body, "[[sase|șase]]", "șase", 1)
	if err := os.WriteFile(file, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	corrected, err := loadSet(dir)
	if err != nil {
		t.Fatal(err)
	}
	if corrected[0].problem != "" || corrected[0].truth != "\nunu doi trei patru cinci\nșase\n" {
		t.Errorf("problem %q truth %q", corrected[0].problem, corrected[0].truth)
	}
}

// tesseractReads is a fakeReader that says it read every page of texts, as Tesseract does.
func tesseractReads(texts map[string]string) *fakeReader {
	pages := map[string]ocr.Page{}
	for page := range texts {
		pages[page] = ocr.Page{Language: "ron", Confidence: 90, Words: 1}
	}
	return &fakeReader{texts: texts, pages: pages}
}

func TestDraftWritesNoReadingMadeInTesseractsPlace(t *testing.T) {
	dir := makeSet(t, map[string]string{"drawn/scans/ro/a.jpg": "a", "drawn/scans/ro/b.jpg": "b"})
	set, err := loadSet(dir)
	if err != nil {
		t.Fatal(err)
	}
	// What a reader answers for a page that Windows read: a text and the zero Page.
	fake := &fakeReader{texts: map[string]string{"a": "by windows", "b": "by windows"}}
	if n, err := draft(t.Context(), set, fake, fake, &bytes.Buffer{}); err == nil || n != 0 {
		t.Errorf("no page read: n %d, err %v, want an error", n, err)
	}

	fake.pages = map[string]ocr.Page{"b": {Language: "ron"}}
	if n, err := draft(t.Context(), set, fake, fake, &bytes.Buffer{}); err != nil || n != 1 {
		t.Errorf("one page read: n %d, err %v, want one draft", n, err)
	}
	if _, err := os.Stat(filepath.Join(dir, "scans/ro/a.txt")); err == nil {
		t.Error("the failed page has a draft")
	}
}
