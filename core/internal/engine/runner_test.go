package engine

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

var fakeServer string

// TestMain compiles the fake server once; every test then runs it as if it were llama-server.
func TestMain(m *testing.M) {
	// The Job Object test re-runs this binary and hands over the server it already built.
	if path := os.Getenv("OPENVATRA_FAKE_SERVER"); path != "" {
		fakeServer = path
		os.Exit(m.Run())
	}
	dir, err := os.MkdirTemp("", "fake-server")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fakeServer = filepath.Join(dir, "fake-server")
	if runtime.GOOS == "windows" {
		fakeServer += ".exe"
	}
	if out, err := exec.Command("go", "build", "-o", fakeServer, "../../testdata/fake-server").CombinedOutput(); err != nil {
		fmt.Fprintf(os.Stderr, "building fake server: %v\n%s", err, out)
		os.Exit(1)
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

// probePort returns a port that is free now, so a test knows where a failed start would have listened.
func probePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

// startFake runs the fake server through a Runner whose port is known, with a deadline of timeout.
func startFake(t *testing.T, timeout time.Duration, ctx context.Context, extra ...string) (Instance, int, error) {
	t.Helper()
	port := probePort(t)
	r := &Runner{port: func() (int, error) { return port, nil }}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	inst, err := r.Start(ctx, Command{Path: fakeServer, Args: extra, PortFlag: "-port", Health: "/health"}, nil)
	if inst != nil {
		t.Cleanup(func() { inst.Stop(time.Second) })
	}
	return inst, port, err
}

func get(t *testing.T, url string) (int, error) {
	t.Helper()
	resp, err := http.Get(url)
	if err != nil {
		return 0, err
	}
	resp.Body.Close()
	return resp.StatusCode, nil
}

func nothingAnswers(t *testing.T, port int) {
	t.Helper()
	if _, err := get(t, fmt.Sprintf("http://127.0.0.1:%d/health", port)); err == nil {
		t.Fatal("a server still answers on the port")
	}
}

func TestStartBecomesReadyThenStopKillsIt(t *testing.T) {
	inst, port, err := startFake(t, 10*time.Second, context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if inst.State() != StateReady {
		t.Fatalf("state = %s, want ready", inst.State())
	}
	if code, err := get(t, inst.BaseURL()+"/v1/models"); err != nil || code != 200 {
		t.Fatalf("GET /v1/models = %d, %v", code, err)
	}

	inst.Stop(5 * time.Second)
	if inst.State() != StateStopped {
		t.Fatalf("state after stop = %s, want stopped", inst.State())
	}
	nothingAnswers(t, port)
}

func TestStartWaitsWhileModelLoads(t *testing.T) {
	begin := time.Now()
	if _, _, err := startFake(t, 10*time.Second, context.Background(), "-load-time", "1s"); err != nil {
		t.Fatal(err)
	}
	if time.Since(begin) < time.Second {
		t.Fatalf("ready after %v, before the fake finished loading", time.Since(begin))
	}
}

func TestStartDeadlineEndsTheStartAndStopsTheProcess(t *testing.T) {
	inst, port, err := startFake(t, time.Second, context.Background(), "-load-time", "1m")
	if err == nil || err.Error() != "health check timed out after 1s" {
		t.Fatalf("err = %v, want health check timed out after 1s", err)
	}
	if inst != nil {
		t.Fatal("an instance came back with the error")
	}
	var se *StartError
	if !errors.Is(err, ErrHealthTimeout) || !errors.As(err, &se) || se.ExitCode != -1 {
		t.Fatalf("err = %#v, want a StartError wrapping ErrHealthTimeout with ExitCode -1", err)
	}
	nothingAnswers(t, port)
}

func TestStartCanBeCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	go func() { time.Sleep(500 * time.Millisecond); cancel() }()
	inst, port, err := startFake(t, 30*time.Second, ctx, "-load-time", "1m")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	if inst != nil {
		t.Fatal("an instance came back with the error")
	}
	nothingAnswers(t, port)
	var se *StartError
	if errors.As(err, &se) {
		t.Fatalf("a cancelled start gave a StartError: %v", err)
	}
}

func TestStartFailsWhenProcessExitsEarly(t *testing.T) {
	inst, _, err := startFake(t, 10*time.Second, context.Background(), "-exit", "3")
	if err == nil {
		t.Fatal("expected an error for a process that exits at once")
	}
	if inst != nil {
		t.Fatal("an instance came back with the error")
	}
}

func TestStartFailsForMissingProgram(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nope.exe")
	var r Runner
	inst, err := r.Start(context.Background(), Command{Path: path, PortFlag: "--port", Health: "/health"}, nil)
	if err == nil || !strings.Contains(err.Error(), path) {
		t.Fatalf("err = %v, want one naming %s", err, path)
	}
	if inst != nil {
		t.Fatal("an instance came back with the error")
	}
}

func TestPortFlagAndPortComeAfterTheCommandsArgs(t *testing.T) {
	// The fake only listens where -port says; ready on the chosen port means the flag reached it intact.
	inst, port, err := startFake(t, 10*time.Second, context.Background(), "-load-time", "0s")
	if err != nil {
		t.Fatal(err)
	}
	if want := fmt.Sprintf("http://127.0.0.1:%d", port); inst.BaseURL() != want {
		t.Fatalf("BaseURL = %s, want %s", inst.BaseURL(), want)
	}
	if code, err := get(t, inst.BaseURL()+"/health"); err != nil || code != 200 {
		t.Fatalf("GET /health = %d, %v", code, err)
	}
}

func TestStartedGetsTheProcessBeforeItIsReady(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var (
		calls, pid int
		findErr    error
		after      time.Duration
		exited     <-chan struct{}
		r          Runner
	)
	begin := time.Now()
	inst, err := r.Start(ctx, Command{Path: fakeServer, Args: []string{"-load-time", "1s"}, PortFlag: "-port", Health: "/health",
		Started: func(p int, done <-chan struct{}) {
			calls, pid, exited, after = calls+1, p, done, time.Since(begin)
			_, findErr = os.FindProcess(p)
		}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer inst.Stop(time.Second)
	if calls != 1 || pid <= 0 || findErr != nil {
		t.Fatalf("Started called %d times, pid %d, %v; want once with a running process", calls, pid, findErr)
	}
	if after >= time.Second {
		t.Fatalf("Started called after %v, when the server was ready", after)
	}
	select {
	case <-exited:
		t.Fatal("exited is closed while the server runs")
	default:
	}
	inst.Stop(5 * time.Second)
	select {
	case <-exited:
	default:
		t.Fatal("exited is not closed after Stop")
	}
}

func TestStartedIsNotCalledForAMissingProgram(t *testing.T) {
	called := false
	var r Runner
	_, err := r.Start(context.Background(), Command{Path: filepath.Join(t.TempDir(), "nope.exe"), PortFlag: "--port", Health: "/health",
		Started: func(int, <-chan struct{}) { called = true }}, nil)
	if err == nil || called {
		t.Fatalf("err = %v, Started called = %v; want an error and no call", err, called)
	}
}

func TestStopTwiceAndWait(t *testing.T) {
	inst, _, err := startFake(t, 10*time.Second, context.Background())
	if err != nil {
		t.Fatal(err)
	}
	inst.Stop(5 * time.Second)
	inst.Stop(5 * time.Second)
	select {
	case <-inst.Wait():
	default:
		t.Fatal("Wait is not closed after Stop")
	}
}

func writeLog(t *testing.T, content string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "stderr.log")
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func asStartError(t *testing.T, err error) *StartError {
	t.Helper()
	var se *StartError
	if !errors.As(err, &se) {
		t.Fatalf("err = %v, want a *StartError", err)
	}
	return se
}

func TestStartErrorKeepsTheLastLines(t *testing.T) {
	var many strings.Builder
	for i := 1; i <= 60; i++ {
		fmt.Fprintf(&many, "line %d\n", i)
	}
	t.Run("an early exit", func(t *testing.T) {
		path := writeLog(t, "a\nb\nc\n")
		_, _, err := startFake(t, 10*time.Second, context.Background(), "-stderr-log", path, "-exit", "3")
		se := asStartError(t, err)
		if !slices.Equal(se.Tail, []string{"a", "b", "c"}) || se.ExitCode != 3 || se.Reason != "process exited before it was ready" {
			t.Fatalf("got tail %q, exit %d, reason %q", se.Tail, se.ExitCode, se.Reason)
		}
	})
	t.Run("only the newest 50", func(t *testing.T) {
		_, _, err := startFake(t, 10*time.Second, context.Background(), "-stderr-log", writeLog(t, many.String()), "-exit", "1")
		se := asStartError(t, err)
		if len(se.Tail) != TailLines || se.Tail[0] != "line 11" || se.Tail[TailLines-1] != "line 60" {
			t.Fatalf("tail = %q", se.Tail)
		}
	})
	t.Run("a last line without a newline", func(t *testing.T) {
		_, _, err := startFake(t, 10*time.Second, context.Background(), "-stderr-log", writeLog(t, "a\nlast"), "-exit", "1")
		if se := asStartError(t, err); !slices.Equal(se.Tail, []string{"a", "last"}) {
			t.Fatalf("tail = %q", se.Tail)
		}
	})
	t.Run("carriage returns are trimmed", func(t *testing.T) {
		_, _, err := startFake(t, 10*time.Second, context.Background(), "-stderr-log", writeLog(t, "a\r\nb\r\n"), "-exit", "1")
		if se := asStartError(t, err); !slices.Equal(se.Tail, []string{"a", "b"}) {
			t.Fatalf("tail = %q", se.Tail)
		}
	})
}

func TestStartDiagnoseGivesTheReason(t *testing.T) {
	for _, tc := range []struct{ name, answer, want string }{
		{"an answer", "Because.", "Because."},
		{"no answer", "", "process exited before it was ready"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var r Runner
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			_, err := r.Start(ctx, Command{Path: fakeServer, Args: []string{"-exit", "1"}, PortFlag: "-port", Health: "/health",
				Diagnose: func(e *StartError) string {
					if e.Reason != "" {
						t.Errorf("Diagnose got Reason %q, want empty", e.Reason)
					}
					return tc.answer
				}}, nil)
			if err == nil || err.Error() != tc.want {
				t.Fatalf("err = %v, want %q", err, tc.want)
			}
		})
	}
}
