// Package ocr reads the text in page images with Windows' own text recognition.
package ocr

import (
	"bytes"
	"context"
	"errors"
	"image"
	_ "image/jpeg" // the two formats a page may have
	_ "image/png"
	"log/slog"
	"net/http"
	"slices"
	"strings"
)

const (
	MaxPages     = 5
	MaxPageBytes = 8 << 20
	maxSide      = 10_000 // what Windows' recogniser takes
	detectChars  = 10_000 // how much of a reading its language is detected from
)

var (
	ErrUnavailable = errors.New("no Windows language with text recognition is installed")
	ErrFailed      = errors.New("windows could not read the text")
	ErrImage       = errors.New("not a page image")
)

type Result struct {
	Texts    []string // one per page, in order
	Language string   // the recogniser to use for the next pages, e.g. "ro-RO"; "" = not known yet
}

// recognized is one recogniser's reading of all pages. The user's own first language comes first.
type recognized struct {
	Language string   `json:"language"`
	Texts    []string `json:"texts"`
}

// Reader reads one call's pages at a time: each call starts a process that can use hundreds of MB.
type Reader struct {
	busy chan struct{} // holds one value while a call runs
	// recognize reads all pages with the recogniser of language, or with every installed one. Replaced in tests.
	recognize func(ctx context.Context, pages [][]byte, language string) ([]recognized, error)
	// detect names the languages a text may be in, best first, e.g. ["ro","it"]. Replaced in tests.
	detect func(text string) []string
}

// New makes a Reader; a nil logger discards.
func New(logger *slog.Logger) *Reader {
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	return &Reader{
		busy: make(chan struct{}, 1),
		recognize: func(ctx context.Context, pages [][]byte, language string) ([]recognized, error) {
			return recognize(ctx, logger, pages, language)
		},
		detect: detectLanguages,
	}
}

// Read recognises up to MaxPages PNG or JPEG pages; language is what an earlier Result named, or "".
func (r *Reader) Read(ctx context.Context, pages [][]byte, language string) (Result, error) {
	if len(pages) < 1 || len(pages) > MaxPages {
		return Result{}, ErrImage
	}
	for _, page := range pages {
		if !isPage(page) {
			return Result{}, ErrImage
		}
	}
	select {
	case r.busy <- struct{}{}:
		defer func() { <-r.busy }()
	case <-ctx.Done():
		return Result{}, ctx.Err()
	}
	// With both ready, select picks either.
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}

	read, err := r.recognize(ctx, pages, language)
	if err != nil {
		return Result{}, err
	}
	if len(read) == 0 {
		return Result{}, ErrUnavailable
	}
	for _, one := range read {
		if len(one.Texts) != len(pages) {
			return Result{}, ErrFailed
		}
	}
	return r.choose(read), nil
}

// choose picks the recogniser that read the pages in their own language: the wrong one damages the text. Damaged text
// still tells its language, so each reading is asked, and the one that names its own recogniser's language wins.
func (r *Reader) choose(read []recognized) Result {
	if len(read) == 1 {
		return Result{Texts: read[0].Texts, Language: read[0].Language}
	}
	installed := make([]string, len(read))
	for i, one := range read {
		installed[i] = primaryTag(one.Language)
	}
	for i, one := range read {
		names := r.detect(firstChars(strings.Join(one.Texts, "\n"), detectChars))
		known := slices.IndexFunc(names, func(name string) bool { return slices.Contains(installed, primaryTag(name)) })
		if known >= 0 && primaryTag(names[known]) == installed[i] {
			return Result{Texts: one.Texts, Language: one.Language}
		}
	}
	// No language, so the next pages are tried in every one again.
	return Result{Texts: read[0].Texts}
}

// primaryTag is the language of a tag without its region: "ro" of "ro-RO".
func primaryTag(tag string) string {
	primary, _, _ := strings.Cut(tag, "-")
	return strings.ToLower(primary)
}

// firstChars is s cut to its first n characters.
func firstChars(s string, n int) string {
	for i := range s {
		if n == 0 {
			return s[:i]
		}
		n--
	}
	return s
}

// isPage tells whether data is a PNG or JPEG of a size Windows takes, from its header only.
func isPage(data []byte) bool {
	if len(data) > MaxPageBytes {
		return false
	}
	if kind := http.DetectContentType(data); kind != "image/png" && kind != "image/jpeg" {
		return false
	}
	c, _, err := image.DecodeConfig(bytes.NewReader(data))
	return err == nil && c.Width >= 1 && c.Width <= maxSide && c.Height >= 1 && c.Height <= maxSide
}
