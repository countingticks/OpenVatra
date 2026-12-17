package main

import (
	"crypto/ed25519"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/catalog"
)

func seed(t *testing.T) []byte {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	return priv.Seed()
}

func TestSignWritesAListCoreAccepts(t *testing.T) {
	s, dir := seed(t), t.TempDir()
	if err := sign(s, nil, dir); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "catalog.json"))
	if err != nil {
		t.Fatal(err)
	}
	sig, err := os.ReadFile(filepath.Join(dir, "catalog.json.sig"))
	if err != nil {
		t.Fatal(err)
	}
	got, err := catalog.ParseSigned(data, sig, ed25519.NewKeyFromSeed(s).Public().(ed25519.PublicKey))
	if err != nil {
		t.Fatal(err)
	}
	want, err := catalog.Builtin()
	if err != nil {
		t.Fatal(err)
	}
	if got.Version != catalog.BuiltinVersion || !reflect.DeepEqual(got.Entries, want) {
		t.Fatalf("version %d, %d entries; want %d, %d", got.Version, len(got.Entries), catalog.BuiltinVersion, len(want))
	}
}

func TestSignRefusesAnotherKey(t *testing.T) {
	other, _, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	err = sign(seed(t), other, dir)
	if err == nil || !strings.Contains(err.Error(), "this key does not match catalog.PublicKey") {
		t.Fatalf("err = %v", err)
	}
	for _, name := range []string{"catalog.json", "catalog.json.sig"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s written (stat err %v)", name, err)
		}
	}
}
