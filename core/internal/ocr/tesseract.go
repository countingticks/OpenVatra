package ocr

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"time"
)

var (
	// errNotStarted: Tesseract or a DLL it needs is missing or broken, or Windows didn't start it, so no other page will
	// do better.
	errNotStarted = errors.New("tesseract could not be started")
	// errPage: Tesseract ran and gave no answer for this page.
	errPage = errors.New("tesseract could not read the page")
)

const pageTimeout = 30 * time.Second

// languageName is the shape of the names in tessdata. A name is an argument and part of a path, so nothing else passes.
var languageName = regexp.MustCompile(`^[a-z]+(_[a-z]+)?$`)

// tesseract is the bundled program: dir has bin/tesseract.exe and tessdata/.
type tesseract struct {
	dir    string
	logger *slog.Logger
}

// read reads a page that clean made, in one language of tessdata, e.g. "ron".
func (p tesseract) read(ctx context.Context, page []byte, language string) (reading, error) {
	if !languageName.MatchString(language) {
		return reading{}, fmt.Errorf("not a language name: %q", language)
	}
	// The data folder is relative to the working folder, which keeps the user's own folder out of the arguments.
	// Mode 3 finds columns.
	out, stderr, err := p.start(ctx, page, "stdin", "stdout", "--tessdata-dir", "tessdata", "-l", language,
		"--dpi", "200", "--psm", "3", "-c", "tessedit_create_txt=1", "-c", "tessedit_create_tsv=1")
	if err != nil {
		return reading{}, err
	}
	read, err := parseAnswer(out, language)
	if err != nil {
		p.warn(0, err, stderr)
		return reading{}, errPage
	}
	return read, nil
}

// run starts the program with these arguments and the page on stdin, and answers its stdout.
func (p tesseract) run(ctx context.Context, page []byte, args ...string) ([]byte, error) {
	out, _, err := p.start(ctx, page, args...)
	return out, err
}

// warn logs a page that failed; stdout is the user's text and stays out.
func (p tesseract) warn(exit int, err error, stderr string) {
	if p.logger != nil {
		p.logger.Warn("tesseract failed", "exit", exit, "err", err, "stderr", stderr)
	}
}
