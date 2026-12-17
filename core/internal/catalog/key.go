package catalog

import (
	"crypto/ed25519"
	"encoding/hex"
)

// publicKeyHex is the owner's catalog key (cmd/catalogsign keygen); its private half stays offline with the owner.
const publicKeyHex = "a423398045e721fe1aa5810888363829f4533dbdb5e822fd663af9df1a6deef9"

// PublicKey checks published lists.
var PublicKey = mustKey(publicKeyHex)

func mustKey(h string) ed25519.PublicKey {
	b, err := hex.DecodeString(h)
	if err != nil || len(b) != ed25519.PublicKeySize {
		panic("catalog: malformed public key")
	}
	return ed25519.PublicKey(b)
}
