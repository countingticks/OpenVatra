//go:build !windows

package api

import (
	"errors"
	"syscall"
)

// addrInUse reports whether a listen failed because another socket holds the address.
func addrInUse(err error) bool { return errors.Is(err, syscall.EADDRINUSE) }
