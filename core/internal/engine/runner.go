// Runner runs one server program: start it, wait until it answers its health check, stop it. The shape follows
// llama-swap's process package, cut down to what core needs (no TTL, no config parsing, no proxying; the router
// adds those).
package engine

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"
)

const (
	healthPollInterval = 250 * time.Millisecond
	// waitDelay bounds how long Wait lingers for output pipes after the process exits.
	// Without it a grandchild holding stdout open would make Stop hang forever.
	waitDelay = 2 * time.Second
	// failStopGrace is how long a failed start lets the process exit before killing it.
	failStopGrace = 5 * time.Second
	// TailLines is how many of a starting server's last output lines a StartError keeps.
	TailLines = 50
)

// ErrHealthTimeout is what a start that ran out of time wraps.
var ErrHealthTimeout = errors.New("health check timed out")

// StartError is a start that failed after the process ran.
type StartError struct {
	Reason   string   // a sentence for the user; Err's text when nothing better is known
	Tail     []string // the server's last output lines, oldest first, at most TailLines
	ExitCode int      // the exit status when the process ended by itself before the start failed; -1 otherwise
	Err      error    // what the runner saw: a health timeout, an early exit
}

func (e *StartError) Error() string { return e.Reason }
func (e *StartError) Unwrap() error { return e.Err }

// Command is one program to run. Args never go through a shell.
type Command struct {
	Path     string
	Args     []string // without the port
	PortFlag string   // "--port"
	Health   string   // "/health"; 200 means ready
	Env      []string // "NAME=value", on top of core's own environment
	// Started is called once, right after the process started and before its first health check; exited closes when
	// the process has gone. nil = not called.
	Started func(pid int, exited <-chan struct{})
	// Diagnose is called once with Reason empty when a start fails after the process ran; its answer, when not "",
	// becomes the Reason. nil = none.
	Diagnose func(e *StartError) string
}

// Runner starts server programs. The zero Runner is ready to use; each Start is its own process.
type Runner struct {
	port func() (int, error) // nil = a free loopback port from the OS; tests fix it
}

// Start runs cmd on a free port and returns once its health path answers 200. The deadline of ctx is the load
// timeout. On any error after the process started its tree is stopped before Start returns.
func (r *Runner) Start(ctx context.Context, cmd Command, log io.Writer) (Instance, error) {
	portFn := r.port
	if portFn == nil {
		portFn = freePort
	}
	port, err := portFn()
	if err != nil {
		return nil, err
	}
	args := append(append([]string{}, cmd.Args...), cmd.PortFlag, fmt.Sprint(port))
	c := exec.Command(cmd.Path, args...)
	if len(cmd.Env) > 0 {
		c.Env = append(os.Environ(), cmd.Env...)
	}
	tail := &tailWriter{log: log}
	c.Stdout = tail
	c.Stderr = tail
	c.WaitDelay = waitDelay
	setProcAttributes(c)
	begin := time.Now()
	if err := c.Start(); err != nil {
		return nil, fmt.Errorf("start %s: %w", cmd.Path, err)
	}
	inst := &instance{port: port, cmd: c, state: StateStarting, done: make(chan struct{})}
	go func() {
		_ = c.Wait()
		inst.mu.Lock()
		inst.state = StateStopped
		inst.mu.Unlock()
		close(inst.done)
	}()
	if cmd.Started != nil {
		cmd.Started(c.Process.Pid, inst.done)
	}

	if err := waitHealthy(ctx, inst.BaseURL()+cmd.Health, begin, inst.done); err != nil {
		inst.Stop(failStopGrace)
		if errors.Is(err, context.Canceled) {
			return nil, err
		}
		return nil, startError(cmd, c, inst, tail, err, !errors.Is(err, ErrHealthTimeout))
	}

	inst.mu.Lock()
	defer inst.mu.Unlock()
	// The process may have died between the last health check and here.
	select {
	case <-inst.done:
		return nil, startError(cmd, c, inst, tail, errors.New("process exited right after becoming healthy"), true)
	default:
	}
	inst.state = StateReady
	return inst, nil
}

// startError builds the error of a start that failed after the process ran. The process is gone (or being stopped)
// by now; done closes after Wait has copied all output, so the tail is complete.
func startError(cmd Command, c *exec.Cmd, inst *instance, tail *tailWriter, err error, exited bool) error {
	<-inst.done
	e := &StartError{Tail: tail.lines(), ExitCode: -1, Err: err}
	if exited && c.ProcessState != nil {
		e.ExitCode = c.ProcessState.ExitCode()
	}
	if cmd.Diagnose != nil {
		e.Reason = cmd.Diagnose(e)
	}
	if e.Reason == "" {
		e.Reason = err.Error()
	}
	return e
}

// tailWriter passes everything on to log and keeps the last TailLines complete lines.
type tailWriter struct {
	log io.Writer // may be nil

	mu      sync.Mutex
	ring    []string
	partial string
}

func (t *tailWriter) Write(p []byte) (int, error) {
	t.mu.Lock()
	t.partial += string(p)
	for {
		i := strings.IndexByte(t.partial, '\n')
		if i < 0 {
			break
		}
		t.ring = append(t.ring, strings.TrimRight(t.partial[:i], "\r"))
		if len(t.ring) > TailLines {
			t.ring = t.ring[1:]
		}
		t.partial = t.partial[i+1:]
	}
	t.mu.Unlock()
	if t.log == nil {
		return len(p), nil
	}
	return t.log.Write(p)
}

// lines returns the kept lines, plus an unfinished last line when it is not empty.
func (t *tailWriter) lines() []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := append([]string{}, t.ring...)
	if last := strings.TrimRight(t.partial, "\r"); last != "" {
		out = append(out, last)
		if len(out) > TailLines {
			out = out[1:]
		}
	}
	return out
}

func waitHealthy(ctx context.Context, url string, begin time.Time, done <-chan struct{}) error {
	client := &http.Client{Timeout: 2 * time.Second}
	ticker := time.NewTicker(healthPollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-done:
			return errors.New("process exited before it was ready")
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				d := time.Duration(0)
				if dl, ok := ctx.Deadline(); ok {
					d = dl.Sub(begin).Round(time.Second)
				}
				return fmt.Errorf("%w after %v", ErrHealthTimeout, d)
			}
			return ctx.Err()
		case <-ticker.C:
		}

		req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if err != nil {
			return err
		}
		resp, err := client.Do(req)
		if err != nil {
			continue // not listening yet
		}
		_ = resp.Body.Close()
		// llama-server answers 503 while the model loads and 200 when ready.
		if resp.StatusCode == http.StatusOK {
			return nil
		}
	}
}

type instance struct {
	port int
	cmd  *exec.Cmd
	done chan struct{} // closed when the OS process has exited

	mu    sync.Mutex
	state State
}

func (i *instance) State() State {
	i.mu.Lock()
	defer i.mu.Unlock()
	return i.state
}

func (i *instance) BaseURL() string { return fmt.Sprintf("http://127.0.0.1:%d", i.port) }

func (i *instance) Wait() <-chan struct{} { return i.done }

// Measured: a plain runner reads no output; the engine that parses it wraps the instance.
func (i *instance) Measured() (Resources, bool) { return Resources{}, false }

// Stop asks the process tree to exit, force-kills it if it is still alive after grace, and returns once it is
// gone. Stopping a stopped instance does nothing.
func (i *instance) Stop(grace time.Duration) {
	select {
	case <-i.done:
		return
	default:
	}
	// On Windows a console program without a window cannot be asked politely, so
	// the request fails fast; then there is no point waiting out the grace period.
	if err := terminateProcessTree(i.cmd); err == nil {
		select {
		case <-i.done:
			return
		case <-time.After(grace):
		}
	}
	_ = killProcessTree(i.cmd)
	<-i.done
}

// freePort asks the OS for an unused loopback port. There is a short window
// before the server binds it; acceptable on a single-user PC.
func freePort() (int, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port, nil
}
