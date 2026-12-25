//go:build windows

package ocr

import (
	"context"
	"errors"
	"os"
	"strings"
	"testing"
	"time"
)

// printedPage is testdata/page.jpg: three printed English lines on a white A4 page.
func printedPage(t *testing.T) []byte {
	t.Helper()
	page, err := os.ReadFile("testdata/page.jpg")
	if err != nil {
		t.Fatal(err)
	}
	return page
}

// windowsRead reads pages with the real Windows; a PC without a recogniser skips the test.
func windowsRead(t *testing.T, pages ...[]byte) Result {
	t.Helper()
	got, err := New(nil).Read(t.Context(), pages, "")
	if errors.Is(err, ErrUnavailable) {
		t.Skip(err)
	}
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Texts) != len(pages) {
		t.Fatalf("%d texts for %d pages", len(got.Texts), len(pages))
	}
	return got
}

func TestWindowsReadsEveryPageByLine(t *testing.T) {
	page := printedPage(t)
	for i, text := range windowsRead(t, page, page).Texts {
		first, third := -1, -1
		for n, line := range strings.Split(text, "\n") {
			if strings.Contains(line, "boiler") && strings.Contains(line, "1987") {
				first = n
			}
			if strings.Contains(line, "valve") {
				third = n
			}
		}
		if first == -1 || third == -1 || first == third {
			t.Errorf("page %d: first line at %d, third at %d in %q", i+1, first, third, text)
		}
	}
}

func TestWindowsReadsAWhitePageAsNoText(t *testing.T) {
	got := windowsRead(t, printedPage(t), pngPage(t, 1240, 1754))
	if !strings.Contains(got.Texts[0], "boiler") || got.Texts[1] != "" {
		t.Errorf("texts = %q", got.Texts)
	}
}

func TestWindowsReadEndsWithItsContext(t *testing.T) {
	pages := [][]byte{printedPage(t)}
	ended, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := New(nil).Read(ended, pages, ""); !errors.Is(err, context.Canceled) {
		t.Errorf("ended before: err = %v, want Canceled", err)
	}
	// Shorter than PowerShell takes to start, so the process is killed.
	short, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	if _, err := New(nil).Read(short, pages, ""); !errors.Is(err, context.DeadlineExceeded) {
		t.Errorf("ended while reading: err = %v, want DeadlineExceeded", err)
	}
}
