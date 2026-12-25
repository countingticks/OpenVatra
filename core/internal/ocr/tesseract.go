package ocr

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"strings"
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

// tesseract is the bundled program: dir has bin/tesseract.exe and tessdata/.
type tesseract struct {
	dir    string
	logger *slog.Logger
}

// read reads a page that clean made, in one language of tessdata, e.g. "ron".
func (p tesseract) read(ctx context.Context, page *cleanedPage, language string) (reading, error) {
	// A name is an argument and part of a path, so nothing else passes.
	if !isLanguage(language) {
		return reading{}, fmt.Errorf("not a language: %q", language)
	}
	mode := "3" // finds columns
	if page.list {
		mode = "6" // takes the page as one block, line by line
	}
	// The data folder is relative to the working folder, which keeps the user's own folder out of the arguments.
	out, stderr, err := p.start(ctx, slog.LevelWarn, page.png, "stdin", "stdout", "--tessdata-dir", "tessdata",
		"-l", language, "--dpi", "200", "--psm", mode, "-c", "tessedit_create_txt=1", "-c", "tessedit_create_tsv=1")
	if err != nil {
		return reading{}, err
	}
	read, err := parseAnswer(out, language)
	if err != nil {
		p.failed(slog.LevelWarn, 0, err, stderr)
		return reading{}, errPage
	}
	return read, nil
}

// script is the script of a page that clean made, as scriptReader names it, or "" when Tesseract can't tell, and the
// quarters clockwise that put the page upright, 0 when Tesseract isn't sure of them.
func (p tesseract) script(ctx context.Context, page *cleanedPage) (string, int) {
	// A page with too little text ends as a failure, which is no reason for a warning.
	out, _, err := p.start(ctx, slog.LevelDebug, page.png, "stdin", "stdout", "--tessdata-dir", "tessdata",
		"--dpi", "200", "--psm", "0")
	if err != nil {
		return "", 0
	}
	said := map[string]string{}
	for line := range strings.Lines(string(out)) {
		if name, value, ok := strings.Cut(line, ": "); ok {
			said[name] = strings.TrimSpace(value)
		}
	}
	degrees, err := strconv.Atoi(said["Rotate"])
	if err != nil || degrees != 90 && degrees != 180 && degrees != 270 {
		return said["Script"], 0
	}
	if sure, err := strconv.ParseFloat(said["Orientation confidence"], 64); err != nil || sure < sureOfTurn {
		return said["Script"], 0
	}
	return said["Script"], degrees / 90
}

// failed logs a page that failed; stdout is the user's text and stays out.
func (p tesseract) failed(level slog.Level, exit int, err error, stderr string) {
	if p.logger != nil {
		p.logger.Log(context.Background(), level, "tesseract failed", "exit", exit, "err", err, "stderr", stderr)
	}
}
