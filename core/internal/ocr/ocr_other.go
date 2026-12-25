//go:build !windows

package ocr

import (
	"context"
	"log/slog"
)

func recognize(context.Context, *slog.Logger, [][]byte, string) ([]recognized, error) {
	return nil, ErrUnavailable
}

func detectLanguages(string) []string { return nil }

func (p tesseract) start(context.Context, slog.Level, []byte, ...string) ([]byte, string, error) {
	return nil, "", errNotStarted
}
