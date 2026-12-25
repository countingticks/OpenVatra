//go:build windows

package ocr

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

//go:embed ocr.ps1
var script string

const (
	runTimeout = 60 * time.Second
	stderrTail = 500 // characters of stderr in the log
)

// recognize runs the script in Windows PowerShell 5.1, the only one with WinRT built in. The script never changes: the
// language and the pages go through stdin.
func recognize(ctx context.Context, logger *slog.Logger, pages [][]byte, language string) ([]recognized, error) {
	system, err := windows.GetSystemDirectory()
	if err != nil {
		logger.Warn("text recognition failed", "err", err)
		return nil, ErrFailed
	}
	runCtx, cancel := context.WithTimeout(ctx, runTimeout)
	defer cancel()
	// No -EncodedCommand and no -ExecutionPolicy: antivirus programs distrust both.
	cmd := exec.CommandContext(runCtx, filepath.Join(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
		"-NoProfile", "-NonInteractive", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	// One inherited from PowerShell 7 makes 5.1 load modules it can't run.
	cmd.Env = slices.DeleteFunc(os.Environ(), func(entry string) bool {
		name, _, _ := strings.Cut(entry, "=")
		return strings.EqualFold(name, "PSModulePath")
	})
	cmd.Stdin = scriptInput(pages, language)
	cmd.WaitDelay = time.Second // a killed process must not leave Wait on its pipes
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr

	err = cmd.Run()
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var answer struct {
		Read *[]recognized `json:"read"`
	}
	if err == nil {
		err = json.Unmarshal(stdout.Bytes(), &answer)
	}
	if err != nil || answer.Read == nil {
		exit := -1 // not started, or killed
		if cmd.ProcessState != nil {
			exit = cmd.ProcessState.ExitCode()
		}
		logger.Warn("text recognition failed", "exit", exit, "err", err, "stderr", tail(stderr.String(), stderrTail))
		return nil, ErrFailed
	}
	return *answer.Read, nil
}

// scriptInput is what ocr.ps1 reads; the pages are not copied.
func scriptInput(pages [][]byte, language string) io.Reader {
	number := func(n int) io.Reader {
		return bytes.NewReader(binary.LittleEndian.AppendUint32(nil, uint32(n)))
	}
	parts := []io.Reader{number(len(language)), strings.NewReader(language), number(len(pages))}
	for _, page := range pages {
		parts = append(parts, number(len(page)), bytes.NewReader(page))
	}
	return io.MultiReader(parts...)
}

// tail is the last n characters of s.
func tail(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	return string(r[max(0, len(r)-n):])
}
