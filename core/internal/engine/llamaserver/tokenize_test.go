//go:build windows

package llamaserver

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// toolStart is one start of the fake tool, as it writes it down.
type toolStart struct {
	PID  uint32
	Args []string
	Env  []string
}

// toolFixture is a Tokenizer over the fake tool, with a model of its own that makes the tool behave as its name says.
type toolFixture struct {
	*Tokenizer
	model string
	log   *bytes.Buffer
}

func newToolFixture(t *testing.T, model string) *toolFixture {
	t.Helper()
	f := &toolFixture{model: filepath.Join(t.TempDir(), model), log: &bytes.Buffer{}}
	f.Tokenizer = NewTokenizer(filepath.Dir(fakeTokenize), slog.New(slog.NewTextHandler(f.log, nil)))
	return f
}

// starts are the tool's starts so far.
func (f *toolFixture) starts(t *testing.T) []toolStart {
	t.Helper()
	data, err := os.ReadFile(f.model + ".starts")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		t.Fatal(err)
	}
	var out []toolStart
	for line := range strings.Lines(string(data)) {
		var s toolStart
		if !strings.HasSuffix(line, "\n") {
			break // still being written
		}
		if err := json.Unmarshal([]byte(line), &s); err != nil {
			t.Fatal(err)
		}
		out = append(out, s)
	}
	return out
}

func TestTokenizerCounts(t *testing.T) {
	mib := strings.Repeat("a", 1<<20)
	for _, tc := range []struct {
		name      string
		model     string // "" = m.gguf
		separator string
		texts     []string
		want      []int
		starts    int
	}{
		{"three texts, an empty one among them", "", "<end>", []string{"one two three", "", "four"}, []int{3, 0, 1}, 1},
		{"line breaks arrive as they are", "", "<end>", []string{"a\nb", "a\r\nb", "a\\nb"}, []int{3, 4, 1}, 1},
		{"one holds the separator", "", "<end>", []string{"a b", "c <end> d", "e"}, []int{2, 3, 1}, 2},
		{"one holds the byte that ends stdin", "", "<end>", []string{"a", "b\x1ac", "d e"}, []int{1, -1, 2}, 1},
		{"one is too large", "", "<end>", []string{"a", mib + mib + "a", "b c"}, []int{1, -1, 2}, 1},
		{"3 MiB take two starts", "", "<end>", []string{mib, mib, mib}, []int{1, 1, 1}, 2},
		{"only empty ones take none", "", "<end>", []string{"", ""}, []int{0, 0}, 0},
		{"no separator", "", "", []string{"a", "b"}, []int{-1, -1}, 0},
		{"a separator that is no special token", "", "x y", []string{"a", "b"}, []int{-1, -1}, 1},
		{"space beside the separator is swallowed", "swallow.gguf", "<end>", []string{"a", "b c"}, []int{-1, -1}, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newToolFixture(t, cmp.Or(tc.model, "m.gguf"))
			got, err := f.Count(t.Context(), f.model, tc.separator, tc.texts)
			if err != nil || !slices.Equal(got, tc.want) {
				t.Fatalf("Count = %v, %v; want %v", got, err, tc.want)
			}
			if n := len(f.starts(t)); n != tc.starts {
				t.Errorf("%d starts, want %d", n, tc.starts)
			}
		})
	}
}

func TestTokenizerGivesTheToolNothingOfTheUsers(t *testing.T) {
	t.Setenv("LLAMA_ARG_CTX_SIZE", "nonsense")
	t.Setenv("HF_TOKEN", "hf_secret")
	f := newToolFixture(t, "m.gguf")
	if _, err := f.Count(t.Context(), f.model, "<end>", []string{"a"}); err != nil {
		t.Fatal(err)
	}
	start := f.starts(t)[0]
	want := []string{"-m", f.model, "--stdin", "--ids", "--no-bos", "--no-escape", "--log-disable", "--offline"}
	if !slices.Equal(start.Args, want) {
		t.Errorf("arguments %q, want %q", start.Args, want)
	}
	if want := []string{"SystemRoot=" + os.Getenv("SystemRoot")}; !slices.Equal(start.Env, want) {
		t.Errorf("environment %q, want %q", start.Env, want)
	}
}

func TestTokenizerFailures(t *testing.T) {
	for _, tc := range []struct{ model, exit string }{{"fail.gguf", "exit=3"}, {"rubbish.gguf", "exit=0"}} {
		t.Run(tc.model, func(t *testing.T) {
			f := newToolFixture(t, tc.model)
			got, err := f.Count(t.Context(), f.model, "<end>", []string{"a private text"})
			if got != nil || err == nil {
				t.Fatalf("Count = %v, %v; want an error", got, err)
			}
			for _, s := range []string{f.log.String(), err.Error()} {
				if strings.Contains(s, "private") || strings.Contains(s, tc.model) {
					t.Errorf("%q holds the text or the model's path", s)
				}
			}
			if s := f.log.String(); strings.Count(s, "level=WARN") != 1 || !strings.Contains(s, tc.exit) {
				t.Errorf("logged %q, want one warning with %s", s, tc.exit)
			}
		})
	}
	t.Run("no folder", func(t *testing.T) {
		if got, err := NewTokenizer("", nil).Count(t.Context(), "m.gguf", "<end>", []string{"a"}); got != nil || err == nil {
			t.Fatalf("Count = %v, %v; want an error", got, err)
		}
	})
}

func TestACancelledCountLeavesNoProcess(t *testing.T) {
	f := newToolFixture(t, "slow.gguf")
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	done := make(chan error, 1)
	go func() {
		_, err := f.Count(ctx, f.model, "<end>", []string{"a private text"})
		done <- err
	}()
	deadline := time.Now().Add(20 * time.Second)
	for len(f.starts(t)) == 0 {
		if time.Now().After(deadline) {
			t.Fatal("the tool didn't start")
		}
		time.Sleep(5 * time.Millisecond)
	}
	process, err := windows.OpenProcess(windows.SYNCHRONIZE, false, f.starts(t)[0].PID)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(process)

	waiting, leave := context.WithCancel(t.Context())
	leave()
	if _, err := f.Count(waiting, f.model, "<end>", []string{"b"}); !errors.Is(err, context.Canceled) {
		t.Errorf("a caller that waited for its turn left with %v", err)
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("Count = %v, want context.Canceled", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Count still waits for the tool")
	}
	if event, err := windows.WaitForSingleObject(process, 5000); err != nil || event != windows.WAIT_OBJECT_0 {
		t.Errorf("the process is still there: %d, %v", event, err)
	}
	if s := f.log.String(); s != "" {
		t.Errorf("logged %q, want nothing", s)
	}
}

func TestTheToolRunsOnceAtATime(t *testing.T) {
	f := newToolFixture(t, "m.gguf")
	var callers sync.WaitGroup
	for range 2 {
		callers.Go(func() {
			for range 3 {
				if got, err := f.Count(t.Context(), f.model, "<end>", []string{"a b"}); err != nil || !slices.Equal(got, []int{2}) {
					t.Errorf("Count = %v, %v; want 2", got, err)
				}
			}
		})
	}
	callers.Wait()
	if n := len(f.starts(t)); n != 6 {
		t.Errorf("%d starts, want 6", n)
	}
	if _, err := os.Stat(f.model + ".overlap"); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("two ran at once: %v", err)
	}
}
