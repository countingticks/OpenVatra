package api

import (
	"errors"

	"golang.org/x/sys/windows"
)

// addrInUse reports whether a listen failed because another socket holds the address.
func addrInUse(err error) bool { return errors.Is(err, windows.WSAEADDRINUSE) }
