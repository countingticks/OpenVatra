//go:build windows

package ocr

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// start runs the program and answers its stdout and the end of its stderr. Every failure is logged, but not the end of
// ctx, which is no failure.
func (p tesseract) start(ctx context.Context, page []byte, args ...string) ([]byte, string, error) {
	if p.dir == "" {
		p.warn(-1, errNotStarted, "")
		return nil, "", errNotStarted
	}
	// The program's path must not be read from the working folder set below.
	dir, err := filepath.Abs(p.dir)
	if err != nil {
		p.warn(-1, err, "")
		return nil, "", errNotStarted
	}
	runCtx, cancel := context.WithTimeout(ctx, pageTimeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, filepath.Join(dir, "bin", "tesseract.exe"), args...)
	cmd.Dir = dir
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	// Nothing of the user's: variables such as TESSDATA_PREFIX change what is read.
	cmd.Env = []string{"SystemRoot=" + os.Getenv("SystemRoot"), "OMP_THREAD_LIMIT=1"}
	cmd.Stdin = bytes.NewReader(page)
	cmd.WaitDelay = time.Second // a killed process must not leave Wait on its pipes
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr

	failed := errPage
	if err = cmd.Start(); err != nil {
		failed = errNotStarted
	} else {
		err = cmd.Wait()
	}
	if ctx.Err() != nil {
		return nil, "", ctx.Err()
	}
	end := tail(stderr.String(), stderrTail)
	if err != nil {
		exit := -1 // not started, or killed
		if cmd.ProcessState != nil {
			exit = cmd.ProcessState.ExitCode()
		}
		p.warn(exit, err, end)
		return nil, "", failed
	}
	return stdout.Bytes(), end, nil
}
