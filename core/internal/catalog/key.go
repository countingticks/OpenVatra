package catalog

import "crypto/ed25519"

// PublicKey checks published lists; its private half stays offline with the owner. nil until the owner's step.
var PublicKey ed25519.PublicKey
