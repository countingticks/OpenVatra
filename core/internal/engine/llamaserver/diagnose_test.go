package llamaserver

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/engine"
)

func TestDiagnose(t *testing.T) {
	timeout := fmt.Errorf("%w after 3m0s", engine.ErrHealthTimeout)
	pinned := "ggml_vulkan: WARNING: failed to allocate 512.00 MB of pinned memory"
	vulkan := "llama_model_load: error loading model: unable to allocate Vulkan0 buffer"
	long := "--" + strings.Repeat("x", 78)
	for _, tc := range []struct {
		name string
		e    engine.StartError
		want string
	}{
		{"architecture beats the file line", engine.StartError{Tail: []string{"llama_model_load: error loading model: error loading model architecture: unknown model architecture: 'qwen9'"}}, sayArchitecture},
		{"vision file", engine.StartError{Tail: []string{"mtmd_init_from_file: failed to load mmproj model from x.gguf. Does this file exist?"}}, sayMmproj},
		{"unknown argument", engine.StartError{Tail: []string{"error: invalid argument: --frobnicate"}}, `llama-server doesn't know the argument "--frobnicate". Check the model's arguments.`},
		{"long argument is cut to 60", engine.StartError{Tail: []string{"error: invalid argument: " + long}}, fmt.Sprintf(`llama-server doesn't know the argument "%s". Check the model's arguments.`, long[:60])},
		{"CUDA before out of memory", engine.StartError{Tail: []string{"CUDA error: out of memory"}}, sayCUDA},
		{"GPU buffer", engine.StartError{Tail: []string{vulkan}}, sayVRAM},
		{"CPU buffer", engine.StartError{Tail: []string{"unable to allocate CPU buffer"}}, sayRAM},
		{"a warning alone is not a cause", engine.StartError{Tail: []string{pinned}, ExitCode: 1}, sayStopped},
		{"a warning then the real line", engine.StartError{Tail: []string{pinned, vulkan}}, sayVRAM},
		{"file", engine.StartError{Tail: []string{"llama_model_load: error loading model: tensor 'blk.0.attn_q.weight' data is not within the file bounds"}}, sayFile},
		{"tensor not found", engine.StartError{Tail: []string{"llama_model_load: error loading model: check_tensor_dims: tensor 'per_layer_token_embd.weight' not found"}}, sayMissing},
		{"missing tensor", engine.StartError{Tail: []string{"llama_model_load: error loading model: missing tensor 'blk.0.attn_q.weight'"}}, sayMissing},
		{"DLL not found", engine.StartError{ExitCode: 3221225781}, sayDLL},
		{"DLL entry point", engine.StartError{ExitCode: 3221225785}, sayDLL},
		{"exited", engine.StartError{ExitCode: 1}, sayStopped},
		{"timeout", engine.StartError{ExitCode: -1, Err: timeout}, sayTimeout},
		{"a line wins over the timeout", engine.StartError{Tail: []string{vulkan}, ExitCode: -1, Err: timeout}, sayVRAM},
		{"nothing known", engine.StartError{ExitCode: -1, Err: errors.New("x")}, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := Diagnose(&tc.e); got != tc.want {
				t.Fatalf("Diagnose = %q, want %q", got, tc.want)
			}
		})
	}
}
