package hf

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func setToken(t *testing.T, tokens *Tokens, token string) {
	t.Helper()
	if err := tokens.Set(token); errors.Is(err, errors.ErrUnsupported) {
		t.Skip("no DPAPI on this system")
	} else if err != nil {
		t.Fatal(err)
	}
}

func tokenFile(dir string) string { return filepath.Join(dir, "secrets", "hf.token") }

func TestTokenSavedEncryptedAndReadBack(t *testing.T) {
	dir := t.TempDir()
	setToken(t, NewTokens(dir, nil), " hf_abc ")
	again := NewTokens(dir, nil)
	if got := again.Get(); got != "hf_abc" || !again.Saved() {
		t.Fatalf("Get = %q, Saved = %v; want hf_abc, true", got, again.Saved())
	}
	blob, err := os.ReadFile(tokenFile(dir))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(blob, []byte("hf_abc")) {
		t.Fatal("the file holds the token in plain text")
	}
}

func TestTokenBadIsRefusedAndNothingWritten(t *testing.T) {
	for name, token := range map[string]string{"empty": "", "space": "a b", "201 bytes": strings.Repeat("a", 201)} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			if err := NewTokens(dir, nil).Set(token); !errors.Is(err, ErrBadToken) {
				t.Fatalf("Set = %v; want ErrBadToken", err)
			}
			if _, err := os.Stat(tokenFile(dir)); !errors.Is(err, os.ErrNotExist) {
				t.Fatalf("a file was written: %v", err)
			}
		})
	}
}

func TestTokenDelete(t *testing.T) {
	dir := t.TempDir()
	tokens := NewTokens(dir, nil)
	setToken(t, tokens, "hf_abc")
	if err := tokens.Delete(); err != nil {
		t.Fatal(err)
	}
	if tokens.Get() != "" {
		t.Fatal("the deleted token is still in memory")
	}
	again := NewTokens(dir, nil)
	if again.Get() != "" || again.Saved() {
		t.Fatalf("after Delete: Get = %q, Saved = %v", again.Get(), again.Saved())
	}
	if err := NewTokens(t.TempDir(), nil).Delete(); err != nil {
		t.Fatalf("Delete with no file = %v", err)
	}
}

func TestTokenUnreadableFileIsNoneWithOneWarning(t *testing.T) {
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Dir(tokenFile(dir)), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tokenFile(dir), []byte("not a dpapi blob"), 0o600); err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	tokens := NewTokens(dir, slog.New(slog.NewTextHandler(&buf, nil)))
	if tokens.Get() != "" || tokens.Get() != "" || tokens.Saved() {
		t.Fatal("an unreadable file reads as a token")
	}
	if n := strings.Count(buf.String(), "hf token unreadable; save it again"); n != 1 {
		t.Fatalf("warned %d times; log = %s", n, buf.String())
	}
}
