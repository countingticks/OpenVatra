package main

import (
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

const (
	plainKind = "plain"
	unchecked = "UNCHECKED" // begins the first line of a text nobody corrected yet
	noText    = "no text"
)

// page is one drawn page of the set.
type page struct {
	name     string // "pages/ro01" or "scans/ro/table/invoice-1", with forward slashes
	document string // "scans/ro/table/invoice": pages of one document are read together, as the app does
	language string // the file, e.g. "ron", from set.json or its folder
	kind     string
	image    string // path of the drawing
	text     string // path of its text, there or not
	truth    string // "" unless checked
	problem  string // why there is no truth
	note     string // from set.json, e.g. old spelling or a page header that the text lacks
}

// entry is a page of set.json.
type entry struct {
	Page     string `json:"page"`
	Language string `json:"language"`
	Kind     string `json:"kind"`
	Note     string `json:"note"`
	Checked  string `json:"checked"`
	Scored   bool   `json:"scored"`
}

// loadSet lists the pages of dir/set.json and the drawn ones below dir/drawn/scans, by name, a document's pages by number.
func loadSet(dir string) ([]page, error) {
	pages, err := listedPages(dir)
	if err != nil {
		return nil, err
	}
	scanned, err := scannedPages(dir)
	if err != nil {
		return nil, err
	}
	pages = append(pages, scanned...)
	slices.SortFunc(pages, func(a, b page) int {
		return cmp.Or(cmp.Compare(a.document, b.document), cmp.Compare(number(a), number(b)), cmp.Compare(a.name, b.name))
	})
	return pages, nil
}

// number is that of a page of a PDF, 0 for a picture.
func number(p page) int {
	n, _ := strconv.Atoi(strings.TrimPrefix(p.name, p.document+"-"))
	return n
}

func listedPages(dir string) ([]page, error) {
	data, err := os.ReadFile(filepath.Join(dir, "set.json"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var entries []entry
	if err := json.Unmarshal(data, &entries); err != nil {
		return nil, fmt.Errorf("set.json: %w", err)
	}
	var pages []page
	for _, e := range entries {
		name := path.Join("pages", e.Page)
		p := page{name: name, document: name, kind: e.Kind, note: e.Note,
			image: filepath.Join(dir, "drawn", filepath.FromSlash(name)+".jpg"),
			text:  filepath.Join(dir, filepath.FromSlash(name)+".txt")}
		if p.language = ocr.LanguageOf(e.Language); p.language == "" {
			return nil, fmt.Errorf("set.json: %s: unknown language %q", e.Page, e.Language)
		}
		if _, err := os.Stat(p.image); err != nil {
			return nil, fmt.Errorf("set.json: %s isn't drawn: %w", e.Page, err)
		}
		switch {
		case !e.Scored:
			p.problem = "not scored"
		case e.Checked == "":
			p.problem = "text not checked"
		default:
			if p.truth, p.problem, err = readTruth(p.text); err != nil {
				return nil, err
			}
		}
		pages = append(pages, p)
	}
	return pages, nil
}

var pdfPage = regexp.MustCompile(`^(.+)-[0-9]+$`)

func scannedPages(dir string) ([]page, error) {
	root := filepath.Join(dir, "drawn", "scans")
	var pages []page
	err := filepath.WalkDir(root, func(file string, d fs.DirEntry, err error) error {
		if err != nil {
			if file == root && errors.Is(err, fs.ErrNotExist) {
				return nil
			}
			return err
		}
		if d.IsDir() || !strings.EqualFold(filepath.Ext(file), ".jpg") {
			return nil
		}
		relative, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		parts := strings.Split(filepath.ToSlash(relative), "/")
		if len(parts) < 2 {
			return nil
		}
		name := path.Join("scans", strings.TrimSuffix(filepath.ToSlash(relative), filepath.Ext(file)))
		p := page{name: name, document: name, kind: plainKind, image: file,
			text: filepath.Join(dir, filepath.FromSlash(name)+".txt")}
		if p.language = ocr.LanguageOf(parts[0]); p.language == "" {
			return fmt.Errorf("scans/%s: unknown language %q", parts[0], parts[0])
		}
		if len(parts) > 2 {
			p.kind = parts[1]
		}
		// Only a PDF's drawings share a document: a picture may end in a number too.
		if m := pdfPage.FindStringSubmatch(name); m != nil {
			if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(m[1])+".pdf")); err == nil {
				p.document = m[1]
			}
		}
		if p.truth, p.problem, err = readTruth(p.text); err != nil {
			return err
		}
		pages = append(pages, p)
		return nil
	})
	return pages, err
}

var choice = regexp.MustCompile(`(?s)\[\[.*?\]\]`)

// readTruth is the text of a file that counts, or why it doesn't.
func readTruth(file string) (truth, problem string, err error) {
	data, err := os.ReadFile(file)
	if errors.Is(err, fs.ErrNotExist) {
		return "", noText, nil
	}
	if err != nil {
		return "", "", err
	}
	text := strings.ReplaceAll(strings.TrimPrefix(string(data), "\ufeff"), "\r\n", "\n")
	first := strings.TrimSpace(text)
	if first == "" {
		return "", "empty text", nil
	}
	if strings.HasPrefix(first, unchecked) {
		return "", "still " + unchecked, nil
	}
	var lines []string
	for _, at := range choice.FindAllStringIndex(text, -1) {
		if strings.Contains(text[at[0]:at[1]], "|") {
			line := strconv.Itoa(strings.Count(text[:at[0]], "\n") + 1)
			if !slices.Contains(lines, line) {
				lines = append(lines, line)
			}
		}
	}
	if lines != nil {
		return "", "[[…|…]] left in line " + strings.Join(lines, ", "), nil
	}
	return text, "", nil
}
