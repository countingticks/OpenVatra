//go:build windows

package llamaserver

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// start runs the tool to its end and answers its stdout and exit code; -1 = it didn't start or was killed. The process
// ends with ctx.
func (t *Tokenizer) start(ctx context.Context, stdin string, args ...string) (out []byte, exit int, err error) {
	// The program's path must not be read from the working folder set below.
	dir, err := filepath.Abs(t.dir)
	if err != nil {
		return nil, -1, errTokenizeStart
	}
	cmd := exec.CommandContext(ctx, filepath.Join(dir, "llama-tokenize.exe"), args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	// Nothing of the user's: LLAMA_ARG_LOG_FILE writes a file in spite of --log-disable, and a wrong LLAMA_ARG_* ends
	// the tool.
	cmd.Env = []string{"SystemRoot=" + os.Getenv("SystemRoot")}
	cmd.Stdin = strings.NewReader(stdin)
	cmd.WaitDelay = time.Second // a killed process must not leave Wait on its pipes
	var stdout bytes.Buffer
	cmd.Stdout = &stdout
	if cmd.Start() != nil {
		return nil, -1, errTokenizeStart
	}
	err = cmd.Wait()
	exit = cmd.ProcessState.ExitCode()
	if err != nil {
		return nil, exit, errTokenizeFailed
	}
	return stdout.Bytes(), exit, nil
}
