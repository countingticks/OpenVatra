package api

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

func apiKeyFile(dir string) string { return filepath.Join(dir, "secrets", "api.key") }

// ensureKey is Ensure that skips where there is no DPAPI.
func ensureKey(t *testing.T, keys *APIKeys) string {
	t.Helper()
	key, err := keys.Ensure()
	if errors.Is(err, errors.ErrUnsupported) {
		t.Skip("no DPAPI on this system")
	} else if err != nil {
		t.Fatal(err)
	}
	return key
}

var wantKey = regexp.MustCompile(`^ov-[0-9a-f]{64}$`)

func TestAPIKeyNoneSaved(t *testing.T) {
	keys := NewAPIKeys(t.TempDir(), nil)
	if got := keys.Get(); got != "" {
		t.Fatalf("Get = %q; want none", got)
	}
	if keys.Matches("ov-" + strings.Repeat("a", 64)) {
		t.Fatal("a key matched with none saved")
	}
	if keys.Matches("") {
		t.Fatal("the empty token matched")
	}
}

func TestAPIKeyEnsureMakesSavesAndKeepsOne(t *testing.T) {
	dir := t.TempDir()
	keys := NewAPIKeys(dir, nil)
	key := ensureKey(t, keys)
	if !wantKey.MatchString(key) {
		t.Fatalf("key %q is not ov- and 64 hex characters", key)
	}
	blob, err := os.ReadFile(apiKeyFile(dir))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(blob, []byte(key)) || bytes.Contains(blob, []byte(key[3:])) {
		t.Fatal("the file holds the key in plain text")
	}
	if again := ensureKey(t, keys); again != key {
		t.Fatalf("second Ensure = %q; want %q", again, key)
	}
	if got := NewAPIKeys(dir, nil).Get(); got != key {
		t.Fatalf("a new APIKeys reads %q; want %q", got, key)
	}
}

func TestAPIKeyRotate(t *testing.T) {
	dir := t.TempDir()
	keys := NewAPIKeys(dir, nil)
	old := ensureKey(t, keys)
	fresh, err := keys.Rotate()
	if err != nil {
		t.Fatal(err)
	}
	if fresh == old || !wantKey.MatchString(fresh) {
		t.Fatalf("Rotate = %q; want a new key unlike %q", fresh, old)
	}
	if keys.Matches(old) {
		t.Fatal("the old key still matches")
	}
	if !keys.Matches(fresh) {
		t.Fatal("the new key does not match")
	}
	if got := NewAPIKeys(dir, nil).Get(); got != fresh {
		t.Fatalf("a new APIKeys reads %q; want the rotated key", got)
	}
}

func TestAPIKeyGarbageFileReadsAsNoneAndIsReplaced(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "secrets"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(apiKeyFile(dir), []byte("not a dpapi blob"), 0o600); err != nil {
		t.Fatal(err)
	}
	keys := NewAPIKeys(dir, nil)
	if got := keys.Get(); got != "" {
		t.Fatalf("Get = %q; want none", got)
	}
	key := ensureKey(t, keys)
	if got := NewAPIKeys(dir, nil).Get(); got != key {
		t.Fatalf("after Ensure the file reads %q; want %q", got, key)
	}
}
