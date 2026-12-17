// Command catalogsign makes the owner's catalog key and signs the published list of suggested models (catalog/).
// It is a dev tool: not bundled, not run by CI. The key file stays offline, outside the repo.
package main

import (
	"bytes"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/countingticks/openvatra/core/internal/catalog"
	"github.com/countingticks/openvatra/core/internal/host"
)

const usage = "usage: catalogsign keygen <key-file>\n       catalogsign sign <key-file> <out-dir>"

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	var err error
	switch {
	case len(args) == 2 && args[0] == "keygen":
		err = keygen(args[1], stdout)
	case len(args) == 3 && args[0] == "sign":
		var seed []byte
		if seed, err = readSeed(args[1]); err == nil {
			if err = sign(seed, catalog.PublicKey, args[2]); err == nil {
				fmt.Fprintf(stdout, "signed catalog version %d\n", catalog.BuiltinVersion)
			}
		}
	default:
		fmt.Fprintln(stderr, usage)
		return 2
	}
	if err != nil {
		fmt.Fprintln(stderr, "catalogsign:", err)
		return 1
	}
	return 0
}

// keygen writes a new seed as hex to path, readable by the current user only, and prints its public key.
func keygen(path string, stdout io.Writer) error {
	if _, err := os.Stat(path); err == nil {
		return fmt.Errorf("%s already exists", path)
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	seed := make([]byte, ed25519.SeedSize)
	if _, err := rand.Read(seed); err != nil {
		return err
	}
	if err := host.WritePrivate(path, []byte(hex.EncodeToString(seed)+"\n")); err != nil {
		return err
	}
	pub := ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey)
	fmt.Fprintf(stdout, "public key: %s\n", hex.EncodeToString(pub))
	return nil
}

func readSeed(path string) ([]byte, error) {
	text, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	seed, err := hex.DecodeString(string(bytes.TrimSpace(text)))
	if err != nil || len(seed) != ed25519.SeedSize {
		return nil, fmt.Errorf("%s is not a catalog key", path)
	}
	return seed, nil
}

// sign writes the built-in list as <outDir>/catalog.json and its signature as catalog.json.sig. want nil takes any
// key; otherwise the seed's public key must be want, so a list is never signed by a key core would refuse.
func sign(seed []byte, want ed25519.PublicKey, outDir string) error {
	if len(seed) != ed25519.SeedSize {
		return errors.New("the key is not a catalog key")
	}
	priv := ed25519.NewKeyFromSeed(seed)
	if want != nil && !priv.Public().(ed25519.PublicKey).Equal(want) {
		return errors.New("this key does not match catalog.PublicKey")
	}
	entries, err := catalog.Builtin()
	if err != nil {
		return err
	}
	data, err := json.MarshalIndent(catalog.Signed{Version: catalog.BuiltinVersion, Entries: entries}, "", "  ")
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return err
	}
	list := filepath.Join(outDir, "catalog.json")
	if err := os.WriteFile(list, data, 0o644); err != nil {
		return err
	}
	return os.WriteFile(list+".sig", catalog.Sign(priv, data), 0o644)
}
