package llamaserver

import (
	"errors"
	"fmt"
	"strings"

	"github.com/countingticks/openvatra/core/internal/engine"
)

const (
	sayArchitecture = "This engine can't run this model's architecture."
	sayMmproj       = "The model's vision file couldn't be loaded."
	sayCUDA         = "The NVIDIA driver reported an error while loading. Updating the driver may help."
	sayRAM          = "The PC ran out of memory while loading. Try a smaller context or placement."
	sayVRAM         = "The GPU ran out of memory while loading. Try a smaller context or placement."
	sayFile         = "The model file couldn't be read. It may be damaged or incomplete."
	sayMissing      = "This model file was published without a part it needs. Try another version of the model."
	sayDLL          = "The engine couldn't start: a file it needs (a DLL) is missing."
	sayStopped      = "The server stopped while loading."
	sayTimeout      = "The model took too long to load."

	invalidArgument = "error: invalid argument: "
	maxArgRunes     = 60
)

// Diagnose turns the last lines llama-server wrote before a failed start into a sentence for the user; "" when
// nothing is known. The first line that matches decides.
func Diagnose(e *engine.StartError) string {
	for _, line := range e.Tail {
		if s := diagnoseLine(line); s != "" {
			return s
		}
	}
	switch {
	case e.ExitCode == 0xC0000135 || e.ExitCode == 0xC0000139:
		return sayDLL
	case e.ExitCode >= 0:
		return sayStopped
	case errors.Is(e.Err, engine.ErrHealthTimeout):
		return sayTimeout
	}
	return ""
}

func diagnoseLine(line string) string {
	switch {
	case strings.Contains(line, "unknown model architecture"):
		return sayArchitecture
	case strings.Contains(line, "failed to load mmproj"):
		return sayMmproj
	case strings.Contains(line, invalidArgument):
		arg := strings.TrimSpace(line[strings.Index(line, invalidArgument)+len(invalidArgument):])
		if r := []rune(arg); len(r) > maxArgRunes {
			arg = string(r[:maxArgRunes])
		}
		return fmt.Sprintf(`llama-server doesn't know the argument "%s". Check the model's arguments.`, arg)
	case strings.Contains(line, "CUDA error"):
		return sayCUDA
	case !strings.Contains(line, "WARNING") && containsAny(line, "ErrorOutOfDeviceMemory", "out of memory", "unable to allocate", "failed to allocate"):
		if strings.Contains(line, "CPU") {
			return sayRAM
		}
		return sayVRAM
	case strings.Contains(line, "error loading model") && (strings.Contains(line, "missing tensor") ||
		strings.Contains(line, "tensor '") && strings.Contains(line, "' not found")):
		return sayMissing
	case strings.Contains(line, "error loading model"):
		return sayFile
	}
	return ""
}

func containsAny(s string, subs ...string) bool {
	for _, sub := range subs {
		if strings.Contains(s, sub) {
			return true
		}
	}
	return false
}
