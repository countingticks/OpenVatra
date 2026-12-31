// Package storetest gives tests a database that is already migrated: running every migration for every test took most of
// the time of the packages that use one. The migrations have tests of their own in package store.
package storetest

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/store"
)

// empty is the file of a new database, made once per test binary.
var empty = sync.OnceValues(func() ([]byte, error) {
	dir, err := os.MkdirTemp("", "openvatra-storetest-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	st, err := store.Open(dir, event.NewBus(1))
	if err != nil {
		return nil, err
	}
	if err := st.Close(); err != nil { // the write-ahead log is in the file from here on
		return nil, err
	}
	return os.ReadFile(filepath.Join(dir, store.FileName))
})

// Dir is a temporary folder with a new, empty database for store.Open.
func Dir(t testing.TB) string {
	t.Helper()
	dir := t.TempDir()
	Fill(t, dir)
	return dir
}

// Fill is Dir for a folder of the test's own.
func Fill(t testing.TB, dir string) {
	t.Helper()
	data, err := empty()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, store.FileName), data, 0o600); err != nil {
		t.Fatal(err)
	}
}
