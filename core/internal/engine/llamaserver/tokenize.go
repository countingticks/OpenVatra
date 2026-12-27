package llamaserver

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
)

const (
	// maxTokenizeBytes is the most text one start gets. Measured: 1 MB takes 1.2 s and 241 MiB, 10 MB 5.6 s and 865 MiB.
	maxTokenizeBytes = 2 << 20
	// endOfInput is the byte that ends stdin for the tool, which reads it as Windows text.
	endOfInput = "\x1a"
	// uncounted is Count's number for a text that can't be counted.
	uncounted = -1
)

// Without a path or the tool's output in them: both may end up in the log.
var (
	errTokenizeStart  = errors.New("llama-tokenize could not be started")
	errTokenizeFailed = errors.New("llama-tokenize failed")
)

// Tokenizer counts texts with the bundled llama-tokenize.exe, which reads only the tokenizer of a model file.
type Tokenizer struct {
	dir  string
	log  *slog.Logger
	turn chan struct{} // holds one value while the tool runs
}

// NewTokenizer uses the tool in dir, the bundled build's folder; "" = every Count fails. A nil logger discards.
func NewTokenizer(dir string, logger *slog.Logger) *Tokenizer {
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	return &Tokenizer{dir: dir, log: logger, turn: make(chan struct{}, 1)}
}

// Count counts each text by itself, as the model file's own tokenizer has it; -1 = that one can't be counted. separator
// is one of the model's special tokens; without one no text can be. One failed start fails them all.
func (t *Tokenizer) Count(ctx context.Context, model, separator string, texts []string) ([]int, error) {
	if t.dir == "" {
		return nil, errTokenizeStart
	}
	counts := make([]int, len(texts))
	var batch []int // the texts of the next start, by index
	size := 0
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		parts := []string{"", "\n"} // the line break shows whether the tokenizer keeps the space beside a separator
		for _, i := range batch {
			parts = append(parts, texts[i])
		}
		ids, err := t.ids(ctx, model, strings.Join(append(parts, ""), separator))
		if err != nil {
			return err
		}
		found := splitIDs(ids, len(batch))
		for at, i := range batch {
			counts[i] = uncounted
			if found != nil {
				counts[i] = found[at]
			}
		}
		batch, size = batch[:0], 0
		return nil
	}
	for i, text := range texts {
		switch {
		case separator == "" || strings.Contains(separator, endOfInput):
			counts[i] = uncounted
		case text == "":
		case len(text) > maxTokenizeBytes || strings.Contains(text, endOfInput):
			counts[i] = uncounted
		case strings.Contains(text, separator):
			ids, err := t.ids(ctx, model, text)
			if err != nil {
				return nil, err
			}
			counts[i] = len(ids)
		default:
			if size+len(text) > maxTokenizeBytes {
				if err := flush(); err != nil {
					return nil, err
				}
			}
			batch, size = append(batch, i), size+len(text)
		}
	}
	if err := flush(); err != nil {
		return nil, err
	}
	return counts, nil
}

// splitIDs is how many ids each of n texts has between the separators, whose id is the first. nil = the ids can't be
// told apart: a separator is missing or is more than one token, or the tokenizer swallowed the line break before the
// texts, and so would swallow their spaces.
func splitIDs(ids []int, n int) []int {
	if len(ids) == 0 {
		return nil
	}
	var pieces []int // the ids after each separator
	for _, id := range ids {
		if id == ids[0] {
			pieces = append(pieces, 0)
		} else {
			pieces[len(pieces)-1]++
		}
	}
	if len(pieces) != n+2 || pieces[0] == 0 || pieces[n+1] != 0 {
		return nil
	}
	return pieces[1 : n+1]
}

// ids is what the tool makes of text. One start at a time: the next caller waits, or leaves with its context.
func (t *Tokenizer) ids(ctx context.Context, model, text string) ([]int, error) {
	select {
	case t.turn <- struct{}{}:
		defer func() { <-t.turn }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	out, exit, err := t.start(ctx, strings.ReplaceAll(text, "\n", "\r\n"),
		"-m", longPath(model), "--stdin", "--ids", "--no-bos", "--no-escape", "--log-disable", "--offline")
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var ids []int
	if err == nil && (json.Unmarshal(out, &ids) != nil || ids == nil) {
		err = errTokenizeFailed
	}
	if err != nil {
		// The exit code alone: the output repeats the user's text.
		t.log.Warn("texts not counted by llama-tokenize", "exit", exit)
		return nil, err
	}
	return ids, nil
}
