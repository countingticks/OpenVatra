package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"unicode"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

const (
	headerMarked = unchecked + " - compare with the scan, choose in every [[first|second]], correct the rest, then delete this line."
	headerPlain  = unchecked + " - compare every word with the scan and correct it, then delete this line."
)

// reader is what the tool needs of *ocr.Reader.
type reader interface {
	Read(ctx context.Context, pages [][]byte, language string) (ocr.Result, error)
}

// draft writes a first text for each page that has no text file, and answers how many.
func draft(ctx context.Context, set []page, tesseract, windows reader, log io.Writer) (int, error) {
	var missing []page
	for _, p := range set {
		if !strings.HasPrefix(p.name, "scans/") {
			continue
		}
		switch _, err := os.Stat(p.text); {
		case errors.Is(err, fs.ErrNotExist):
			missing = append(missing, p)
		case err != nil:
			return 0, err
		}
	}
	written, anyRead := 0, false
	for _, group := range groups(missing) {
		images, err := readImages(group)
		if err != nil {
			return written, err
		}
		first, err := tesseract.Read(ctx, images, group[0].language)
		if err != nil {
			return written, fmt.Errorf("%s: %w", group[0].name, err)
		}
		// Without Windows' reading only the marks are left out.
		second, secondErr := windows.Read(ctx, images, "")
		if ctx.Err() != nil {
			return written, ctx.Err()
		}
		for i, p := range group {
			// Windows read it in Tesseract's place: as a draft, the text would lean towards Windows.
			if first.Pages[i] == (ocr.Page{}) {
				fmt.Fprintf(log, "%s: no draft, Tesseract couldn't read the page\n", p.text)
				continue
			}
			anyRead = true
			text, marks := first.Texts[i], 0
			// Without the recogniser of the page's language, Windows' reading is noise.
			if secondErr == nil && ocr.LanguageOf(second.Language) == p.language {
				if marked, count, ok := merge(text, second.Texts[i]); ok {
					text, marks = marked, count
				}
			}
			created, err := writeDraft(p.text, text, marks)
			if err != nil {
				return written, err
			}
			if created {
				written++
				fmt.Fprintf(log, "%s: %d marks\n", p.text, marks)
			}
		}
	}
	if len(missing) > 0 && !anyRead {
		return written, errors.New("Tesseract read no page")
	}
	return written, nil
}

// groups are the pages of each document, up to as many as are read together. The pages of a document follow each other.
func groups(pages []page) [][]page {
	var all [][]page
	for len(pages) > 0 {
		end := 1
		for end < len(pages) && end < ocr.MaxPages && pages[end].document == pages[0].document {
			end++
		}
		all, pages = append(all, pages[:end]), pages[end:]
	}
	return all
}

func readImages(pages []page) ([][]byte, error) {
	var images [][]byte
	for _, p := range pages {
		image, err := os.ReadFile(p.image)
		if err != nil {
			return nil, err
		}
		images = append(images, image)
	}
	return images, nil
}

// writeDraft never opens a file that is there.
func writeDraft(file, text string, marks int) (bool, error) {
	header := headerPlain
	if marks > 0 {
		header = headerMarked
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return false, err
	}
	f, err := os.OpenFile(file, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if errors.Is(err, fs.ErrExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	text = strings.TrimRightFunc(strings.ReplaceAll(text, "\r\n", "\n"), unicode.IsSpace)
	_, err = f.WriteString(header + "\n\n" + text + "\n")
	return true, errors.Join(err, f.Close())
}

// word is a word of a text and where it is in it.
type word struct {
	text       string
	start, end int
}

func wordsOf(text string) []word {
	var all []word
	start := -1
	for i, r := range text + " " {
		switch {
		case !unicode.IsSpace(r):
			if start < 0 {
				start = i
			}
		case start >= 0:
			all = append(all, word{text[start:i], start, i})
			start = -1
		}
	}
	return all
}

// merge is the first text with the places marked where the second has other words: "[[între|intre]]". marks is how
// many; ok is false, and the text unmarked, when the texts differ too much to mark.
func merge(first, second string) (text string, marks int, ok bool) {
	a, b := wordsOf(first), wordsOf(second)
	// common[i][j] is how many words a[i:] and b[j:] share in order.
	common := make([][]int32, len(a)+1)
	for i := range common {
		common[i] = make([]int32, len(b)+1)
	}
	for i := len(a) - 1; i >= 0; i-- {
		for j := len(b) - 1; j >= 0; j-- {
			if a[i].text == b[j].text {
				common[i][j] = common[i+1][j+1] + 1
			} else {
				common[i][j] = max(common[i+1][j], common[i][j+1])
			}
		}
	}

	var out strings.Builder
	cursor, marked := 0, 0
	for i, j := 0, 0; i < len(a) || j < len(b); {
		if i < len(a) && j < len(b) && a[i].text == b[j].text {
			i, j = i+1, j+1
			continue
		}
		fromA, fromB := i, j
		for (i < len(a) || j < len(b)) && !(i < len(a) && j < len(b) && a[i].text == b[j].text) {
			if j == len(b) || (i < len(a) && common[i+1][j] >= common[i][j+1]) {
				i++
			} else {
				j++
			}
		}
		marks++
		marked += i - fromA
		var other []string
		for _, w := range b[fromB:j] {
			other = append(other, w.text)
		}
		mark := func(own string) string { return "[[" + own + "|" + strings.Join(other, " ") + "]]" }
		switch {
		case i > fromA:
			start, end := a[fromA].start, a[i-1].end
			out.WriteString(first[cursor:start])
			out.WriteString(mark(first[start:end]))
			cursor = end
		case i < len(a): // words only the second has, before this one
			out.WriteString(first[cursor:a[i].start])
			out.WriteString(mark("") + " ")
			cursor = a[i].start
		default: // and at the end
			end := len(strings.TrimRightFunc(first, unicode.IsSpace))
			out.WriteString(first[cursor:max(cursor, end)])
			if end > 0 {
				out.WriteString(" ")
			}
			out.WriteString(mark(""))
			cursor = max(cursor, end)
		}
	}
	if marked*4 > len(a) {
		return first, 0, false
	}
	out.WriteString(first[cursor:])
	return out.String(), marks, true
}
