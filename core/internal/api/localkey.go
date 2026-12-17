package api

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"sync"

	"github.com/countingticks/openvatra/core/internal/host"
	"github.com/countingticks/openvatra/core/internal/secret"
)

var apiKeyPattern = regexp.MustCompile(`^ov-[0-9a-f]{64}$`)

// APIKeys keeps the local API's key in <dir>/secrets/api.key, DPAPI-encrypted for the current user.
type APIKeys struct {
	dir    string
	log    *slog.Logger
	mu     sync.Mutex
	value  string
	loaded bool
}

// NewAPIKeys reads nothing yet: the file is read on the first use.
func NewAPIKeys(dir string, log *slog.Logger) *APIKeys {
	if log == nil {
		log = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	return &APIKeys{dir: dir, log: log}
}

func (k *APIKeys) path() string { return filepath.Join(k.dir, "secrets", "api.key") }

// Get is the saved key, read and decrypted once; "" = none. A file that doesn't decrypt (another user or PC) or holds
// no valid key reads as none.
func (k *APIKeys) Get() string {
	k.mu.Lock()
	defer k.mu.Unlock()
	return k.load()
}

// load is Get with k.mu held.
func (k *APIKeys) load() string {
	if k.loaded {
		return k.value
	}
	k.loaded, k.value = true, ""
	blob, err := os.ReadFile(k.path())
	if errors.Is(err, os.ErrNotExist) {
		return ""
	}
	var plain []byte
	if err == nil {
		plain, err = secret.Unprotect(blob)
	}
	if err != nil || !apiKeyPattern.Match(plain) {
		k.log.Warn("api key unreadable; a new one is made when needed")
		return ""
	}
	k.value = string(plain)
	return k.value
}

// Ensure is the saved key, or a new one made and saved when there is none.
func (k *APIKeys) Ensure() (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	if v := k.load(); v != "" {
		return v, nil
	}
	return k.replace()
}

// Rotate saves a new key; the old one stops matching at once.
func (k *APIKeys) Rotate() (string, error) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.load()
	return k.replace()
}

// replace makes a key and saves it; on failure the value in memory is left as it was. k.mu is held.
func (k *APIKeys) replace() (string, error) {
	var raw [32]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "", err
	}
	key := "ov-" + hex.EncodeToString(raw[:])
	blob, err := secret.Protect([]byte(key))
	if err != nil {
		return "", err
	}
	if err := os.MkdirAll(filepath.Join(k.dir, "secrets"), 0o700); err != nil {
		return "", err
	}
	if err := host.WritePrivate(k.path(), blob); err != nil {
		return "", err
	}
	k.value, k.loaded = key, true
	return key, nil
}

// Matches reports, in constant time, whether token is the saved key; false when none is saved or token is "".
func (k *APIKeys) Matches(token string) bool {
	if token == "" {
		return false
	}
	key := k.Get()
	return key != "" && subtle.ConstantTimeCompare([]byte(token), []byte(key)) == 1
}
