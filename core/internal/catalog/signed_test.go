package catalog

import (
	"crypto/ed25519"
	"encoding/base64"
	"errors"
	"testing"
)

func testKey(t *testing.T) (ed25519.PublicKey, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	return pub, priv
}

func TestParseSignedReadsASignedList(t *testing.T) {
	pub, priv := testKey(t)
	data := []byte(`{"version":4,"entries":[` + entryJSON("", "") + `]}`)
	sig := Sign(priv, data)

	for name, s := range map[string][]byte{"as signed": sig, "trailing CRLF": append(sig[:len(sig)-1:len(sig)-1], "\r\n"...)} {
		t.Run(name, func(t *testing.T) {
			got, err := ParseSigned(data, s, pub)
			if err != nil {
				t.Fatal(err)
			}
			if got.Version != 4 || len(got.Entries) != 1 || got.Entries[0].ID != "m-1" || got.Entries[0].Files[0].SizeBytes != 10 {
				t.Fatalf("got %+v", got)
			}
		})
	}
}

func TestParseSignedRefusesABadSignature(t *testing.T) {
	pub, priv := testKey(t)
	_, other := testKey(t)
	data := []byte(`{"version":2,"entries":[` + entryJSON("", "") + `]}`)
	changed := append([]byte(nil), data...)
	changed[len(changed)-2] = ' '
	short := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, data)[:63])

	tests := map[string]struct {
		data, sig []byte
		key       ed25519.PublicKey
	}{
		"one byte changed":  {changed, Sign(priv, data), pub},
		"another key":       {data, Sign(other, data), pub},
		"63-byte signature": {data, []byte(short), pub},
		"nil key":           {data, Sign(priv, data), nil},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := ParseSigned(tt.data, tt.sig, tt.key); !errors.Is(err, ErrBadSignature) {
				t.Fatalf("err = %v, want ErrBadSignature", err)
			}
		})
	}
}

func TestParseSignedRefusesABadFile(t *testing.T) {
	pub, priv := testKey(t)
	tests := map[string]string{
		"unknown top-level field": `{"version":2,"extra":1,"entries":[` + entryJSON("", "") + `]}`,
		"unknown entry field":     `{"version":2,"entries":[` + entryJSON(`"rank"`, `"rnak"`) + `]}`,
		"version 0":               `{"version":0,"entries":[` + entryJSON("", "") + `]}`,
		"baseUrl":                 `{"version":2,"entries":[` + entryJSON(`"rank":1`, `"rank":1,"baseUrl":"http://127.0.0.1:1"`) + `]}`,
		"repeated id":             `{"version":2,"entries":[` + entryJSON("", "") + `,` + entryJSON("", "") + `]}`,
	}
	for name, data := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := ParseSigned([]byte(data), Sign(priv, []byte(data)), pub); !errors.Is(err, ErrBadFile) {
				t.Fatalf("err = %v, want ErrBadFile", err)
			}
		})
	}
}
