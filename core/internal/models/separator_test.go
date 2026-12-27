package models

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSeparator(t *testing.T) {
	arch := strKV("general.architecture", "llama")
	list := kv{"tokenizer.ggml.tokens", typeArray, append(append(append(le32(typeString), le64(3)...), gstr("a")...),
		append(gstr("b"), gstr("<end>")...)...)}
	id := func(n uint32) kv { return u32KV("tokenizer.ggml.eos_token_id", n) }
	whole := buildHeader(3, arch, id(2), list)
	for _, tc := range []struct {
		name string
		data []byte
		want string
		fail bool
	}{
		{"the list first", buildHeader(3, arch, list, u32KV("x", 1), id(2)), "<end>", false},
		{"the id first", buildHeader(3, id(2), arch, list), "<end>", false},
		{"no id", buildHeader(3, arch, list), "", false},
		{"an id outside the list", buildHeader(3, list, id(3)), "", false},
		{"no list", buildHeader(3, arch, id(2)), "", false},
		{"a list of numbers", buildHeader(3, arrKV("tokenizer.ggml.tokens", 1, 2, 3), id(2)), "", false},
		{"cut inside the list", whole[:len(whole)-2], "", true},
		{"not a model", []byte("hello world"), "", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "m.gguf")
			if err := os.WriteFile(path, tc.data, 0o600); err != nil {
				t.Fatal(err)
			}
			got, err := Separator(path)
			if got != tc.want || (err != nil) != tc.fail {
				t.Fatalf("Separator = %q, %v; want %q, an error: %v", got, err, tc.want, tc.fail)
			}
		})
	}
}
