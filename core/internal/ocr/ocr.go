// Package ocr reads the text in page images with the bundled Tesseract, and with Windows' own text recognition where that
// can't.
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
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	MaxPages     = 5
	MaxPageBytes = 8 << 20
	maxSide      = 10_000 // what Windows' recogniser takes
	detectChars  = 10_000 // how much of a reading its language is detected from
	unsureUnder  = 85     // a page with words below it probably has wrong text
)

var (
	ErrUnavailable = errors.New("nothing on this PC can read text in pictures")
	ErrFailed      = errors.New("the text could not be read")
	ErrImage       = errors.New("not a page image")
)

// Page is how Tesseract read one page; the zero value when it didn't.
type Page struct {
	Language   string  // the file it was read with, e.g. "ron"
	Confidence float64 // 0 to 100; 0 without words
	Words      int
}

type Result struct {
	Texts    []string // one per page, in order
	Language string   // "ron", or a Windows tag such as "ro-RO" when Windows read; "" = not known yet
	Unsure   []int    // the pages whose text may be wrong or incomplete, by position from 0, ascending
	Pages    []Page   // one per page, in order
}

// recognized is one recogniser's reading of all pages. The user's own first language comes first.
type recognized struct {
	Language string   `json:"language"`
	Texts    []string `json:"texts"`
}

// Reader reads one call's pages at a time: each call starts processes that can use hundreds of MB.
type Reader struct {
	busy   chan struct{} // holds one value while a call runs
	slots  chan struct{} // one value per page that is cleaned or read by Tesseract
	engine engine        // nil = only Windows reads. Replaced in tests.
	logger *slog.Logger
	// recognize reads all pages with the recogniser of language, or with every installed one. Replaced in tests.
	recognize func(ctx context.Context, pages [][]byte, language string) ([]recognized, error)
	// detect names the languages a text may be in, best first, e.g. ["ro","it"]. Replaced in tests.
	detect func(text string) []string
}

// New makes a Reader; tesseractDir has bin and tessdata, "" = only Windows reads. A nil logger discards.
func New(tesseractDir string, logger *slog.Logger) *Reader {
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	r := &Reader{
		busy:   make(chan struct{}, 1),
		slots:  make(chan struct{}, min(max(runtime.NumCPU()/2, 1), 4)),
		logger: logger,
		recognize: func(ctx context.Context, pages [][]byte, language string) ([]recognized, error) {
			return recognize(ctx, logger, pages, language)
		},
		detect: detectLanguages,
	}
	if tesseractDir != "" {
		r.engine = tesseract{dir: tesseractDir, logger: logger}
	}
	return r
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

	start := time.Now()
	read, unsure, group, err := r.readPages(ctx, pages, language)
	if err != nil {
		return Result{}, err
	}
	result := Result{Texts: make([]string, len(pages)), Language: group, Unsure: unsure, Pages: make([]Page, len(pages))}
	var failed []int
	turned := 0
	for i, one := range read {
		if one == nil {
			failed = append(failed, i)
			continue
		}
		result.Texts[i] = one.Text
		result.Pages[i] = Page{Language: one.Language, Confidence: one.Confidence, Words: one.Words}
		if one.Page.turned {
			turned++
		}
	}
	byWindows := 0
	if len(failed) > 0 {
		if isLanguage(language) {
			language = "" // Windows has other names
		}
		windows, err := r.readWithWindows(ctx, pages, failed, language)
		switch {
		case ctx.Err() != nil:
			return Result{}, ctx.Err()
		case err != nil && len(failed) == len(pages):
			return Result{}, err
		case err != nil:
			r.logger.Warn("no text recognition could read some pages", "pages", len(failed), "err", err)
			result.Unsure = append(result.Unsure, failed...)
			slices.Sort(result.Unsure)
		default:
			byWindows = len(failed)
			for i, page := range failed {
				result.Texts[page] = windows.Texts[i]
			}
			if len(failed) == len(pages) {
				result.Language = windows.Language
			}
		}
	}
	// Never the text.
	r.logger.Info("read page images", "tesseract", len(pages)-len(failed), "windows", byWindows,
		"turned", turned, "unsure", len(result.Unsure), "language", result.Language, "took", time.Since(start).Round(time.Millisecond))
	return result, nil
}

// readPages reads the pages with Tesseract. A page it couldn't read is nil; the numbers are the positions of the read
// ones that are unsure; the language is that of the group, "" when it isn't known yet. The errors are ErrImage and the
// end of ctx.
func (r *Reader) readPages(ctx context.Context, pages [][]byte, language string) ([]*found, []int, string, error) {
	none := make([]*found, len(pages))
	if r.engine == nil {
		return none, nil, "", nil
	}
	f := finder{engine: r.engine, detect: r.detect, slots: r.slots, clean: clean}
	cleaned, err := cleanAll(ctx, f, pages)
	if err != nil {
		return nil, nil, "", err
	}
	read, group := make([]*found, len(pages)), language
	if !isLanguage(language) {
		read, language, group, err = findLanguage(ctx, f, cleaned)
	}
	if err == nil && language != "" {
		err = readRest(ctx, f, cleaned, read, language)
	}
	if ctx.Err() != nil {
		return nil, nil, "", ctx.Err()
	}
	if err != nil { // errNotStarted
		return none, nil, "", nil
	}
	unsure, err := unsurePages(ctx, f, read)
	if err != nil {
		return nil, nil, "", err
	}
	return read, unsure, group, nil
}

// unsurePages are the positions of the read pages whose text may be wrong, by its confidence, or incomplete, by what
// missed sees on the page they were made of. The only error is the end of ctx.
func unsurePages(ctx context.Context, f finder, read []*found) ([]int, error) {
	unsure := make([]bool, len(read))
	err := together(ctx, len(read), func(ctx context.Context, i int) error {
		one := read[i]
		if one == nil {
			return nil
		}
		if one.Words > 0 && one.Confidence < unsureUnder {
			unsure[i] = true
			return nil
		}
		var err error
		unsure[i], err = f.missing(ctx, *one)
		return stops(ctx, err)
	})
	if err != nil {
		return nil, err
	}
	var positions []int
	for i, is := range unsure {
		if is {
			positions = append(positions, i)
		}
	}
	return positions, nil
}

// cleanAll cleans the pages, several at a time; one that is too large is nil.
func cleanAll(ctx context.Context, f finder, pages [][]byte) ([]*cleanedPage, error) {
	cleaned, errs := make([]*cleanedPage, len(pages)), make([]error, len(pages))
	var wg sync.WaitGroup
	for i, page := range pages {
		wg.Go(func() {
			if errs[i] = f.take(ctx); errs[i] != nil {
				return
			}
			defer f.free()
			cleaned[i], errs[i] = clean(ctx, page, 0)
		})
	}
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if errors.Is(errors.Join(errs...), ErrImage) {
		return nil, ErrImage
	}
	return cleaned, nil
}

// findLanguage finds the language of the group on the first page with enough text for it, else on the one with the most.
// The first page is read alone: mostly it has enough, and a Tesseract that can't start is tried once. If it hasn't, all
// others are read at the same time, as with little text on every page one after the other takes long.
// It answers the readings of that page and of the others it read, the language to read the others in, "" without any
// words, and the group's, which is "" too when the page has too little text to be sure. A page that failed is set to nil
// in cleaned, so it isn't read again.
func findLanguage(ctx context.Context, f finder, cleaned []*cleanedPage) ([]*found, string, string, error) {
	read := make([]*found, len(cleaned))
	// Each call writes only its own page's values.
	first := func(ctx context.Context, i int) error {
		one, err := f.first(ctx, cleaned[i])
		if err != nil {
			cleaned[i] = nil
			return stops(ctx, err)
		}
		read[i] = &one
		return nil
	}
	alone := slices.IndexFunc(cleaned, func(page *cleanedPage) bool { return page != nil })
	if alone < 0 {
		return read, "", "", nil
	}
	if err := first(ctx, alone); err != nil {
		return nil, "", "", err
	}
	if read[alone] == nil || letters(read[alone].Text) < enoughLetters {
		err := together(ctx, len(cleaned), func(ctx context.Context, i int) error {
			if i == alone || cleaned[i] == nil {
				return nil
			}
			return first(ctx, i)
		})
		if err != nil {
			return nil, "", "", err
		}
	}
	chosen, most := -1, 0
	for i, one := range read {
		if one == nil {
			continue
		}
		if count := letters(one.Text); count > most {
			chosen, most = i, count
		}
		if most >= enoughLetters {
			break
		}
	}
	if chosen < 0 {
		return read, "", "", nil
	}
	best, err := f.best(ctx, *read[chosen])
	if err != nil {
		return nil, "", "", err
	}
	// Marks the page as done: a page in another language is looked for only among the others.
	cleaned[chosen], read[chosen] = nil, &best
	if letters(best.Text) < enoughLetters {
		return read, best.Language, "", nil
	}
	return read, best.Language, best.Language, nil
}

// readRest reads the pages that cleaned still has in the language of the group, or in their own when they are in another.
func readRest(ctx context.Context, f finder, cleaned []*cleanedPage, read []*found, language string) error {
	return together(ctx, len(cleaned), func(ctx context.Context, i int) error {
		if cleaned[i] == nil {
			return nil
		}
		page, made := cleaned[i], read[i]
		read[i] = nil
		if made != nil {
			page = made.Page // turned, when it lay on its side
		}
		if made == nil || made.Language != language {
			again, err := f.read(ctx, page, language)
			if err != nil {
				return stops(ctx, err)
			}
			made = &again
		}
		one, err := f.upright(ctx, *made)
		if err != nil {
			return stops(ctx, err)
		}
		look := f.foreign(one)
		if one.Words == 0 { // an empty page, or one that can't be read as it lies
			if look, err = f.missing(ctx, one); err != nil {
				return stops(ctx, err)
			}
		}
		if look {
			if one, err = f.other(ctx, one); err != nil {
				return stops(ctx, err)
			}
		}
		read[i] = &one
		return nil
	})
}

// together runs do for 0 to count-1 at the same time and answers once all have ended. Its error is errNotStarted, which
// ends the others, as no other page would do better, or the end of ctx.
func together(ctx context.Context, count int, do func(ctx context.Context, i int) error) error {
	all, cancel := context.WithCancel(ctx)
	defer cancel()
	errs := make([]error, count)
	var wg sync.WaitGroup
	for i := range count {
		wg.Go(func() {
			if errs[i] = do(all, i); errors.Is(errs[i], errNotStarted) {
				cancel()
			}
		})
	}
	wg.Wait()
	return stops(ctx, errors.Join(errs...))
}

// readWithWindows reads the numbered pages with Windows' recognition, as they came in.
func (r *Reader) readWithWindows(ctx context.Context, pages [][]byte, numbers []int, language string) (Result, error) {
	chosen := make([][]byte, len(numbers))
	for i, number := range numbers {
		chosen[i] = pages[number]
	}
	read, err := r.recognize(ctx, chosen, language)
	if err != nil {
		return Result{}, err
	}
	if len(read) == 0 {
		return Result{}, ErrUnavailable
	}
	for _, one := range read {
		if len(one.Texts) != len(chosen) {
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
