//go:build windows

package ocr

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
)

// start runs the program and answers its stdout and the end of its stderr. Every failure is logged at level, but not
// the end of ctx, which is no failure.
func (p tesseract) start(ctx context.Context, level slog.Level, page []byte, args ...string) ([]byte, string, error) {
	if p.dir == "" {
		p.failed(level, -1, errNotStarted, "")
		return nil, "", errNotStarted
	}
	// The program's path must not be read from the working folder set below.
	dir, err := filepath.Abs(p.dir)
	if err != nil {
		p.failed(level, -1, err, "")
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

	answer := errPage
	if err = cmd.Start(); err != nil {
		answer = errNotStarted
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
			if notLoaded(exit) {
				answer = errNotStarted
			}
		}
		p.failed(level, exit, err, end)
		return nil, "", answer
	}
	return stdout.Bytes(), end, nil
}

// notLoaded tells whether a process ended because Windows couldn't load the program, such as when an antivirus took one
// of its DLLs: the process starts and ends with one of these codes before the program runs.
func notLoaded(exit int) bool {
	switch windows.NTStatus(uint32(exit)) {
	case windows.STATUS_DLL_NOT_FOUND, windows.STATUS_ENTRYPOINT_NOT_FOUND, windows.STATUS_ORDINAL_NOT_FOUND,
		windows.STATUS_INVALID_IMAGE_FORMAT, windows.STATUS_DLL_INIT_FAILED:
		return true
	}
	return false
}
