package llamacpp

import (
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/engine"
)

// cacheFixture is a disk cache on a temporary folder with one model folder, whose limits and clock a test changes.
type cacheFixture struct {
	*diskCache
	t     *testing.T
	root  string
	model string // a model folder
	bytes int64  // the size limit
	free  uint64
	clock time.Time
	fail  error // diskFree's error
}

func newCacheFixture(t *testing.T, limit int64) *cacheFixture {
	t.Helper()
	f := &cacheFixture{t: t, root: t.TempDir(), bytes: limit, free: 100 << 30, clock: time.Now()}
	f.model = filepath.Join(f.root, "model")
	f.reopen()
	return f
}

// reopen is core starting again on the same folder and a model making its own.
func (f *cacheFixture) reopen() {
	defer f.mkdir(f.model)
	f.diskCache = newDiskCache(f.root, func() int64 { return f.bytes },
		func(string) (uint64, error) { return f.free, f.fail }, func() time.Time { return f.clock },
		slog.New(slog.DiscardHandler))
}

func (f *cacheFixture) mkdir(dir string) {
	f.t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		f.t.Fatal(err)
	}
}

// put writes size bytes to path, last used age ago.
func (f *cacheFixture) put(path string, size int, age time.Duration) {
	f.t.Helper()
	if err := os.WriteFile(path, make([]byte, size), 0o600); err != nil {
		f.t.Fatal(err)
	}
	used := f.clock.Add(-age)
	if err := os.Chtimes(path, used, used); err != nil {
		f.t.Fatal(err)
	}
}

// saved puts key's finished file of 100 bytes in the model folder.
func (f *cacheFixture) saved(key string, age time.Duration) {
	f.t.Helper()
	f.put(f.file(f.model, key), 100, age)
}

// store writes key's file as llama-server would and commits it.
func (f *cacheFixture) store(key string, size int) (bool, error) {
	f.t.Helper()
	f.put(f.partial(f.model, key), size, 0)
	return f.commit(f.model, key)
}

func (f *cacheFixture) mustStore(key string, size int) {
	f.t.Helper()
	if kept, err := f.store(key, size); err != nil || !kept {
		f.t.Fatalf("commit of %s = %v, %v", key, kept, err)
	}
}

// want checks which of the keys have a file in the model folder.
func (f *cacheFixture) want(all []string, kept ...string) {
	f.t.Helper()
	for _, key := range all {
		if got, want := f.size(f.model, key) > 0, slices.Contains(kept, key); got != want {
			f.t.Errorf("file of %s there = %v, want %v", key, got, want)
		}
	}
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func TestDiskCacheTrim(t *testing.T) {
	keys := []string{"a", "b", "c"}
	const day = 24 * time.Hour

	t.Run("the oldest file goes when they are over the limit", func(t *testing.T) {
		f := newCacheFixture(t, 250)
		f.saved("a", 3*time.Hour)
		f.saved("b", 2*time.Hour)
		f.saved("c", time.Hour)
		f.trim()
		f.want(keys, "b", "c")
	})

	t.Run("a touched file counts as used", func(t *testing.T) {
		f := newCacheFixture(t, 250)
		f.saved("a", 3*time.Hour)
		f.saved("b", 2*time.Hour)
		f.saved("c", time.Hour)
		f.touch(f.model, "a")
		f.trim()
		f.want(keys, "a", "c")
	})

	t.Run("a file unused for over 30 days goes", func(t *testing.T) {
		f := newCacheFixture(t, 1000)
		f.saved("a", 31*day)
		f.saved("b", 29*day)
		f.trim()
		f.want(keys, "b")
	})

	t.Run("limit 0 removes all and stores nothing", func(t *testing.T) {
		f := newCacheFixture(t, 1000)
		f.saved("a", time.Hour)
		f.saved("b", 0)
		f.bytes = 0
		f.trim()
		f.want(keys)
		if f.mayStore("a", 1) {
			t.Error("mayStore with a limit of 0")
		}
	})

	t.Run("a new file over the limit by itself is not kept", func(t *testing.T) {
		f := newCacheFixture(t, 250)
		kept, err := f.store("a", 300)
		if err != nil || kept {
			t.Fatalf("commit = %v, %v, want false, nil", kept, err)
		}
		f.want(keys)
	})
}

func TestDiskCacheNeedsFreeSpace(t *testing.T) {
	for name, tc := range map[string]struct {
		free uint64
		err  error
		want bool
	}{
		"19 GiB":       {19 << 30, nil, false},
		"20 GiB":       {20 << 30, nil, true},
		"not known":    {0, errors.New("no such disk"), true},
		"plenty there": {500 << 30, nil, true},
	} {
		t.Run(name, func(t *testing.T) {
			f := newCacheFixture(t, 1000)
			f.free, f.fail = tc.free, tc.err
			if got := f.mayStore("a", 100); got != tc.want {
				t.Fatalf("mayStore = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestDiskCacheDailyLimit(t *testing.T) {
	open := func(t *testing.T) *cacheFixture {
		f := newCacheFixture(t, 1000)
		f.perDay = 250
		return f
	}

	t.Run("counts across restarts until the next day", func(t *testing.T) {
		f := open(t)
		f.mustStore("a", 100)
		if !f.mayStore("b", 100) {
			t.Fatal("mayStore = false after 100 of 250 bytes")
		}
		f.mustStore("b", 100)
		if f.mayStore("c", 100) {
			t.Fatal("mayStore = true after 200 of 250 bytes")
		}
		f.reopen()
		f.perDay = 250
		if f.mayStore("c", 100) {
			t.Fatal("mayStore = true after a restart")
		}
		f.clock = f.clock.AddDate(0, 0, 1)
		if !f.mayStore("c", 100) {
			t.Fatal("mayStore = false on the next day")
		}
	})

	t.Run("an unreadable count is 0 and gets replaced", func(t *testing.T) {
		f := open(t)
		if err := os.WriteFile(filepath.Join(f.root, "written.json"), []byte("{cut"), 0o600); err != nil {
			t.Fatal(err)
		}
		f.reopen()
		f.perDay = 250
		if !f.mayStore("a", 250) {
			t.Fatal("mayStore = false with an unreadable count")
		}
		f.mustStore("a", 200)
		f.reopen()
		f.perDay = 250
		if f.mayStore("b", 100) {
			t.Fatal("the new count was not stored")
		}
	})

	t.Run("a forgotten chat's file counts too", func(t *testing.T) {
		f := open(t)
		f.forget("a")
		if kept, err := f.store("a", 200); kept || err != nil {
			t.Fatalf("commit = %v, %v, want false, nil", kept, err)
		}
		if f.mayStore("b", 100) {
			t.Fatal("the bytes written for a forgotten chat were not counted")
		}
	})
}

func TestDiskCacheForget(t *testing.T) {
	f := newCacheFixture(t, 1000)
	other := filepath.Join(f.root, "other")
	f.mkdir(other)
	f.saved("a", 0)
	f.put(f.file(other, "a"), 100, 0)
	f.saved("b", 0)

	f.forget("a")

	if f.size(f.model, "a") != 0 || f.size(other, "a") != 0 {
		t.Error("a file of the forgotten chat is left")
	}
	f.want([]string{"a", "b"}, "b")
	if f.mayStore("a", 1) {
		t.Error("mayStore for a forgotten chat")
	}
	if kept, err := f.store("a", 100); kept || err != nil {
		t.Errorf("commit = %v, %v, want false, nil", kept, err)
	}
	if f.size(f.model, "a") != 0 || exists(f.partial(f.model, "a")) {
		t.Error("a later save left a file")
	}
}

func TestDiskCacheCommitWithoutAFile(t *testing.T) {
	f := newCacheFixture(t, 1000)
	f.saved("a", 0)
	if kept, err := f.commit(f.model, "a"); err == nil || kept {
		t.Fatalf("commit = %v, %v, want an error", kept, err)
	}
	f.want([]string{"a"}, "a")
}

func TestDiskCacheFolder(t *testing.T) {
	f := newCacheFixture(t, 1000)
	model := filepath.Join(t.TempDir(), "m.gguf")
	f.put(model, 10, time.Hour)
	spec := engine.Spec{Model: "m", Path: model, Args: []string{"--x", "1"}, Shape: engine.Shape{FileBytes: 10}}
	folder := func(spec engine.Spec, engineName string) string {
		t.Helper()
		dir, err := f.folder(spec, engineName)
		if err != nil {
			t.Fatal(err)
		}
		if !filepath.IsAbs(dir) || !exists(dir) {
			t.Fatalf("folder %q is not an existing full path", dir)
		}
		return dir
	}
	first := folder(spec, "vulkan")
	if got := folder(spec, "vulkan"); got != first {
		t.Errorf("the same spec gives %q, then %q", first, got)
	}
	args, size := spec, spec
	args.Args = []string{"--x 1"}
	size.Shape.FileBytes = 11
	for name, got := range map[string]string{
		"other args":   folder(args, "vulkan"),
		"another size": folder(size, "vulkan"),
		"other engine": folder(spec, "cuda"),
	} {
		if got == first {
			t.Errorf("%s: the same folder", name)
		}
	}
	f.put(model, 10, 2*time.Hour)
	if folder(spec, "vulkan") == first {
		t.Error("another mtime: the same folder")
	}
	spec.Path = filepath.Join(t.TempDir(), "missing.gguf")
	if _, err := f.folder(spec, "vulkan"); err == nil {
		t.Error("a missing model file is no error")
	}
}

func TestNewDiskCacheCleansUp(t *testing.T) {
	t.Run("unfinished files and empty folders go", func(t *testing.T) {
		f := newCacheFixture(t, 1000)
		empty, partial := filepath.Join(f.root, "empty"), f.partial(f.model, "b")
		f.mkdir(empty)
		f.saved("a", 0)
		f.put(partial, 100, 0)
		f.reopen()
		if exists(partial) || exists(empty) {
			t.Errorf("left: unfinished file %v, empty folder %v", exists(partial), exists(empty))
		}
		f.want([]string{"a"}, "a")
	})

	t.Run("a missing folder stays missing", func(t *testing.T) {
		dir := filepath.Join(t.TempDir(), "kv")
		newDiskCache(dir, func() int64 { return 1000 }, nil, time.Now, slog.New(slog.DiscardHandler))
		if exists(dir) {
			t.Error("the folder was created")
		}
	})
}
