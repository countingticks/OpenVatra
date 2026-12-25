// Command ocreval reads a set of scans with Tesseract and with Windows' recognition and prints how much each gets
// wrong. It is a dev tool behind `npm run eval:ocr`, which draws the scans first: not bundled, not run by CI.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"time"

	"github.com/countingticks/openvatra/core/internal/ocr"
)

const usage = "usage: ocreval [--set dir] [--tesseract dir] [--draft]"

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

type options struct {
	set, tesseract string
	draft          bool
}

// parse answers the options, or the exit code to end with.
func parse(args []string, stderr io.Writer) (options, int, bool) {
	var o options
	fs := flag.NewFlagSet("ocreval", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.StringVar(&o.set, "set", "../private/eval/ocr", "folder of the set")
	fs.StringVar(&o.tesseract, "tesseract", "../resources/tesseract", "folder with Tesseract's bin and tessdata")
	fs.BoolVar(&o.draft, "draft", false, "write a first text for each page that has none")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return o, 0, false
		}
		return o, 2, false
	}
	if fs.NArg() > 0 {
		fmt.Fprintln(stderr, usage)
		return o, 2, false
	}
	return o, 0, true
}

func run(args []string, stdout, stderr io.Writer) int {
	o, code, ok := parse(args, stderr)
	if !ok {
		return code
	}
	dir, err := filepath.Abs(o.tesseract)
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	// Without it Windows would read in its place, without a word.
	if _, err := os.Stat(filepath.Join(dir, "bin", "tesseract.exe")); err != nil {
		fmt.Fprintln(stderr, "no Tesseract (npm run fetch:tesseract):", err)
		return 1
	}
	return evaluate(o, stdout, stderr, ocr.New(dir, nil), ocr.New("", nil))
}

// runWith is run with the readers given.
func runWith(args []string, stdout, stderr io.Writer, tesseract, windows reader) int {
	o, code, ok := parse(args, stderr)
	if !ok {
		return code
	}
	return evaluate(o, stdout, stderr, tesseract, windows)
}

func evaluate(o options, stdout, stderr io.Writer, tesseract, windows reader) int {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	fail := func(err error) int {
		fmt.Fprintln(stderr, err)
		return 1
	}
	set, err := loadSet(o.set)
	if err != nil {
		return fail(err)
	}
	if o.draft {
		written, err := draft(ctx, set, tesseract, windows, stderr)
		if err != nil {
			return fail(err)
		}
		if set, err = loadSet(o.set); err != nil {
			return fail(err)
		}
		left := 0
		for _, p := range set {
			if strings.HasPrefix(p.name, "scans/") && p.problem != "" {
				left++
			}
		}
		fmt.Fprintf(stdout, "%d drafts written, %d texts left to check\n", written, left)
		return 0
	}
	results, err := measure(ctx, set, tesseract, windows, stderr)
	if err != nil {
		return fail(err)
	}
	writeReport(stdout, set, results)
	return 0
}

// reading is what one engine made of one page.
type reading struct {
	score score
	took  time.Duration // its share of the time of the pages read together
}

type result struct {
	page            page
	tesseract       reading
	windows         reading
	read            ocr.Page // how Tesseract read it; the zero value = it didn't
	unsure          bool
	windowsLanguage string // the file of the language Windows read it in, "" = none
}

// measure reads the checked pages, a document's pages together and without a language, as the app reads the first group
// of a PDF.
func measure(ctx context.Context, set []page, tesseract, windows reader, log io.Writer) ([]result, error) {
	var checked []page
	for _, p := range set {
		if p.truth != "" {
			checked = append(checked, p)
		}
	}
	if len(checked) == 0 {
		return nil, errors.New("no checked page: run with --draft, correct the drafts and run again")
	}
	var results []result
	anyRead := false
	for _, group := range groups(checked) {
		fmt.Fprintf(log, "reading %s (%d pages)\n", group[0].document, len(group))
		images, err := readImages(group)
		if err != nil {
			return nil, err
		}
		read := func(r reader) (ocr.Result, time.Duration, error) {
			start := time.Now()
			got, err := r.Read(ctx, images, "")
			if err != nil {
				return got, 0, fmt.Errorf("%s: %w", group[0].document, err)
			}
			return got, time.Since(start) / time.Duration(len(group)), nil
		}
		first, firstTook, err := read(tesseract)
		if err != nil {
			return nil, err
		}
		second, secondTook, err := read(windows)
		if err != nil {
			return nil, err
		}
		for i, p := range group {
			r := result{page: p, read: first.Pages[i], windowsLanguage: ocr.LanguageOf(second.Language)}
			text := first.Texts[i]
			if r.read == (ocr.Page{}) {
				text = "" // Windows read it in Tesseract's place
			} else {
				anyRead = true
			}
			for _, position := range first.Unsure {
				r.unsure = r.unsure || position == i
			}
			r.tesseract = reading{compare(p.truth, text, p.language), firstTook}
			r.windows = reading{compare(p.truth, second.Texts[i], p.language), secondTook}
			results = append(results, r)
		}
	}
	if !anyRead {
		return nil, errors.New("Tesseract read no page")
	}
	return results, nil
}
