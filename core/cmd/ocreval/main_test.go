package main

import (
	"bytes"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

// word is in every text, and must be in no output.
const secretWord = "zebrină"

// text is n words, the first wrong of them with one wrong letter; a word has 8 characters with its space.
func text(n, wrong int) string {
	words := make([]string, n)
	for i := range words {
		words[i] = secretWord
		if i < wrong {
			words[i] = "xebrină"
		}
	}
	return strings.Join(words, " ")
}

// measured is a set of two checked scans, "ro" and "en", whose readings have so many wrong characters.
func measured(t *testing.T, tessRo, winRo, tessEn, winEn int) (dir string, tesseract, windows *fakeReader) {
	t.Helper()
	dir = makeSet(t, map[string]string{
		"drawn/scans/ro/a.jpg": "ro", "scans/ro/a.txt": text(125, 0),
		"drawn/scans/en/table/b.jpg": "en", "scans/en/table/b.txt": text(125, 0),
		"drawn/scans/ro/c.jpg": "c", "scans/ro/c.txt": "UNCHECKED - x\n\n" + text(3, 0),
	})
	tesseract = &fakeReader{
		texts: map[string]string{"ro": text(125, tessRo), "en": text(125, tessEn)},
		pages: map[string]ocr.Page{"ro": {Language: "ron", Confidence: 90, Words: 125},
			"en": {Language: "ron", Confidence: 70, Words: 125}},
	}
	windows = &fakeReader{
		languages: map[string]string{"ro": "ro-RO", "en": "en-US"},
		texts:     map[string]string{"ro": text(125, winRo), "en": text(125, winEn)},
	}
	return dir, tesseract, windows
}

func runTool(t *testing.T, dir string, tesseract, windows reader) (code int, stdout, stderr string) {
	t.Helper()
	var out, errOut bytes.Buffer
	code = runWith([]string{"--set", dir}, &out, &errOut, tesseract, windows)
	if strings.Contains(out.String()+errOut.String(), "ebrin") {
		t.Errorf("a word of a text was printed: %s%s", out.String(), errOut.String())
	}
	return code, out.String(), errOut.String()
}

// hasRow tells whether a line of out has these fields, whatever the spaces between them.
func hasRow(out string, fields ...string) bool {
	for line := range strings.Lines(out) {
		if strings.Join(strings.Fields(line), " ") == strings.Join(fields, " ") {
			return true
		}
	}
	return false
}

func TestReportHasEveryRow(t *testing.T) {
	// 999 characters each: 10 wrong = 1.0% of characters, 8.0% of words.
	dir, tesseract, windows := measured(t, 10, 20, 0, 40)
	code, out, errOut := runTool(t, dir, tesseract, windows)
	if code != 0 {
		t.Fatalf("code %d: %s", code, errOut)
	}
	rows := [][]string{
		{"scans/en/table/b", "0.0", "0.0", "0.0", "0.0", "4.0", "32.0", "32.0", "0.0", "ron!", "70", "0.0s", "0.0s"},
		{"scans/ro/a", "1.0", "8.0", "8.0", "0.0", "2.0", "16.0", "16.0", "0.0", "ron", "90", "0.0s", "0.0s"},
		{"eng", "1", "0.0", "0.0", "0.0", "0.0", "4.0", "32.0", "32.0", "0.0"},
		{"ron", "1", "1.0", "8.0", "8.0", "0.0", "2.0", "16.0", "16.0", "0.0"},
		{"plain", "1", "1.0", "8.0", "8.0", "0.0", "2.0", "16.0", "16.0", "0.0"},
		{"table", "1", "0.0", "0.0", "0.0", "0.0", "4.0", "32.0", "32.0", "0.0"},
		{"all", "2", "0.5", "4.0", "4.0", "0.0", "3.0", "24.0", "24.0", "0.0"},
		{"scans/ro/c:", "still", "UNCHECKED"},
	}
	for _, row := range rows {
		if !hasRow(out, row...) {
			t.Errorf("no row %q in:\n%s", row, out)
		}
	}
	for _, part := range []string{"Own scans", "Tesseract stays the default", "0 of 0 pages", "0 of 2 others"} {
		if !strings.Contains(out, part) {
			t.Errorf("no %q in:\n%s", part, out)
		}
	}
	if !strings.Contains(errOut, "reading scans/ro/a") {
		t.Errorf("no progress in %q", errOut)
	}
}

func TestReportDecidesTheDefault(t *testing.T) {
	tests := map[string]struct {
		tessRo, winRo int
		want          string
	}{
		"0.6 points worse in Romanian": {16, 10, "the owner decides: Tesseract is 0.6 points worse in ron"},
		"0.4 points worse in Romanian": {14, 10, "Tesseract stays the default"},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			dir, tesseract, windows := measured(t, tt.tessRo, tt.winRo, 0, 100)
			if _, out, _ := runTool(t, dir, tesseract, windows); !strings.Contains(out, tt.want) {
				t.Errorf("no %q in:\n%s", tt.want, out)
			}
		})
	}
}

func TestReportNamesAFailedPage(t *testing.T) {
	dir, tesseract, windows := measured(t, 0, 0, 0, 0)
	delete(tesseract.pages, "en")
	code, out, errOut := runTool(t, dir, tesseract, windows)
	if code != 0 {
		t.Fatalf("code %d: %s", code, errOut)
	}
	if !hasRow(out, "scans/en/table/b", "100.0", "100.0", "100.0", "0.0", "0.0", "0.0", "0.0", "0.0", "failed", "-",
		"0.0s", "0.0s") {
		t.Errorf("no failed row in:\n%s", out)
	}
}

func TestRunEnds(t *testing.T) {
	t.Run("without a page that Tesseract read", func(t *testing.T) {
		dir, tesseract, windows := measured(t, 0, 0, 0, 0)
		tesseract.pages = nil
		if code, _, errOut := runTool(t, dir, tesseract, windows); code != 1 || !strings.Contains(errOut, "Tesseract") {
			t.Errorf("code %d, %q", code, errOut)
		}
	})
	t.Run("without a checked page", func(t *testing.T) {
		dir := makeSet(t, map[string]string{"drawn/scans/ro/a.jpg": "ro"})
		code, _, errOut := runTool(t, dir, &fakeReader{}, &fakeReader{})
		if code != 1 || !strings.Contains(errOut, "--draft") {
			t.Errorf("code %d, %q", code, errOut)
		}
	})
	t.Run("on wrong arguments", func(t *testing.T) {
		for _, args := range [][]string{{"--nope"}, {"extra"}} {
			var out bytes.Buffer
			if code := runWith(args, &out, &out, &fakeReader{}, &fakeReader{}); code != 2 {
				t.Errorf("%q: code %d", args, code)
			}
		}
	})
}
