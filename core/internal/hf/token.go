package hf

import (
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/countingticks/openvatra/core/internal/host"
	"github.com/countingticks/openvatra/core/internal/secret"
)

const maxTokenChars = 200

var ErrBadToken = errors.New("hf: bad token")

// Tokens keeps the user's Hugging Face token in <dir>/secrets/hf.token, DPAPI-encrypted for the current user.
type Tokens struct {
	dir    string
	log    *slog.Logger
	mu     sync.Mutex
	value  string
	loaded bool
}

// NewTokens reads nothing yet: the file is read on the first Get.
func NewTokens(dir string, log *slog.Logger) *Tokens {
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &Tokens{dir: dir, log: log}
}

func (t *Tokens) path() string { return filepath.Join(t.dir, "secrets", "hf.token") }

// Get is the saved token, read and decrypted once; "" = none. A file that doesn't decrypt (another user or PC) or
// holds no valid token reads as none.
func (t *Tokens) Get() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.loaded {
		return t.value
	}
	t.loaded, t.value = true, ""
	blob, err := os.ReadFile(t.path())
	if errors.Is(err, os.ErrNotExist) {
		return ""
	}
	var plain []byte
	if err == nil {
		plain, err = secret.Unprotect(blob)
	}
	if err != nil || !validToken(string(plain)) {
		t.log.Warn("hf token unreadable; save it again")
		return ""
	}
	t.value = string(plain)
	return t.value
}

// Saved says whether a token is saved.
func (t *Tokens) Saved() bool { return t.Get() != "" }

// Set saves the token, DPAPI-encrypted and owner-only; one that isn't 1–200 printable ASCII characters once trimmed
// is ErrBadToken and nothing is written.
func (t *Tokens) Set(token string) error {
	token = strings.TrimSpace(token)
	if !validToken(token) {
		return ErrBadToken
	}
	blob, err := secret.Protect([]byte(token))
	if err != nil {
		return err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if err := os.MkdirAll(filepath.Join(t.dir, "secrets"), 0o700); err != nil {
		return err
	}
	if err := host.WritePrivate(t.path(), blob); err != nil {
		return err
	}
	t.value, t.loaded = token, true
	return nil
}

// Delete removes the saved token; none saved is not an error.
func (t *Tokens) Delete() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if err := os.Remove(t.path()); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	t.value, t.loaded = "", true
	return nil
}

// validToken is the search keys' rule: 1–200 bytes, each printable ASCII other than space.
func validToken(token string) bool {
	if token == "" || len(token) > maxTokenChars {
		return false
	}
	for i := 0; i < len(token); i++ {
		if token[i] < 0x21 || token[i] > 0x7e {
			return false
		}
	}
	return true
}
