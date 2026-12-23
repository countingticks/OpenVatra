//go:build !windows

package userfile

import (
	"context"
	"errors"
)

type disk struct{}

var system disk

func (disk) file(context.Context, string, bool) (File, []byte, error) {
	return File{}, nil, errors.ErrUnsupported
}
