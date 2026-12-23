// Package userfile reads a file of the user's by its path, without letting the path, or a link on the way, lead to the
// network or a device: only opening such a path would make Windows sign in to that server. No error holds the path.
package userfile

import (
	"context"
	"errors"
	"time"
)

const (
	// MaxSize is the largest file Read answers, in bytes.
	MaxSize = 100 << 20
	// Timeout is how long one call may take, waiting for its turn included.
	Timeout = 10 * time.Second
	// atOnce is how many calls may be inside Windows; one on a dead drive can be stuck there for minutes.
	atOnce = 4
)

var (
	// ErrRefused is a path that is not on a drive, or that leads off one.
	ErrRefused = errors.New("this path can't be used")
	// ErrMissing is a file that isn't there or can't be opened, a folder, or a drive that doesn't answer in time.
	ErrMissing = errors.New("the file couldn't be opened")
	// ErrTooLarge is a file over MaxSize.
	ErrTooLarge = errors.New("the file is too large")
)

// File is a file that was opened. Path is its final path, X:\…, with every link followed.
type File struct {
	Path string
	Size int64
}

// Find opens the file and answers where it really is and its size; it reads nothing.
func Find(ctx context.Context, path string) (File, error) {
	f, _, err := system.file(ctx, path, false)
	return f, err
}

// Read is Find with the file's bytes, from the same open file. With ErrTooLarge the File is still filled in.
func Read(ctx context.Context, path string) (File, []byte, error) {
	return system.file(ctx, path, true)
}

// limits bounds the calls into Windows, which can't be cancelled.
type limits struct {
	timeout time.Duration
	slots   chan struct{}
}

type loaded struct {
	file File
	data []byte
	err  error
}

// run calls load in its own goroutine and stops waiting for it after the timeout or with ctx. load closes what it
// opened and gives its slot back whenever it returns.
func (l limits) run(ctx context.Context, load func() (File, []byte, error)) (File, []byte, error) {
	if err := ctx.Err(); err != nil {
		return File{}, nil, err
	}
	timeout := time.NewTimer(l.timeout)
	defer timeout.Stop()
	select {
	case l.slots <- struct{}{}:
	case <-timeout.C:
		return File{}, nil, ErrMissing
	case <-ctx.Done():
		return File{}, nil, ctx.Err()
	}
	done := make(chan loaded, 1)
	go func() {
		defer func() { <-l.slots }()
		f, data, err := load()
		done <- loaded{f, data, err}
	}()
	select {
	case r := <-done:
		return r.file, r.data, r.err
	case <-timeout.C:
		return File{}, nil, ErrMissing
	case <-ctx.Done():
		return File{}, nil, ctx.Err()
	}
}
