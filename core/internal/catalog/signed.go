package catalog

import (
	"bytes"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
)

// Signed is a published list as its file holds it.
type Signed struct {
	Version int     `json:"version"`
	Entries []Entry `json:"entries"`
}

// Errors of ParseSigned.
var (
	ErrBadSignature = errors.New("catalog: bad signature")
	ErrBadFile      = errors.New("catalog: unreadable list")
)

// ParseSigned checks sig against key over data's exact bytes, then parses data. Nothing of data is read before the
// signature holds, so an unsigned file never reaches the JSON decoder.
func ParseSigned(data, sig []byte, key ed25519.PublicKey) (Signed, error) {
	if len(key) != ed25519.PublicKeySize {
		return Signed{}, ErrBadSignature
	}
	raw, err := base64.StdEncoding.DecodeString(string(bytes.TrimSpace(sig)))
	if err != nil || len(raw) != ed25519.SignatureSize || !ed25519.Verify(key, data, raw) {
		return Signed{}, ErrBadSignature
	}

	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields() // applies inside entries too
	var s Signed
	if err := dec.Decode(&s); err != nil {
		return Signed{}, fmt.Errorf("%w: %w", ErrBadFile, err)
	}
	if s.Version < 1 {
		return Signed{}, fmt.Errorf("%w: version %d", ErrBadFile, s.Version)
	}
	// A published list may never point downloads at another host.
	if err := check(s.Entries, false); err != nil {
		return Signed{}, fmt.Errorf("%w: %w", ErrBadFile, err)
	}
	return s, nil
}

// Sign is the .sig file's text for data: the standard base64 of ed25519.Sign(priv, data), then "\n".
func Sign(priv ed25519.PrivateKey, data []byte) []byte {
	return []byte(base64.StdEncoding.EncodeToString(ed25519.Sign(priv, data)) + "\n")
}
