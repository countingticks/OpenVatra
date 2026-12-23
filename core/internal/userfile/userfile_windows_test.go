package userfile

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

var ctx = context.Background()

// tempDir is t.TempDir() as Windows names it, without 8.3 names.
func tempDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func write(t *testing.T, path, text string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func command(t *testing.T, name string, args ...string) {
	t.Helper()
	if out, err := exec.Command(name, args...).CombinedOutput(); err != nil {
		t.Fatalf("%s %v: %v %s", name, args, err, out)
	}
}

// wantRead checks that Read and Find of path give the file at want with this text.
func wantRead(t *testing.T, path, want, text string) {
	t.Helper()
	file := File{Path: want, Size: int64(len(text))}
	if got, data, err := Read(ctx, path); err != nil || got != file || string(data) != text {
		t.Fatalf("read = %+v, %q, %v, want %+v, %q", got, data, err, file, text)
	}
	if got, err := Find(ctx, path); err != nil || got != file {
		t.Fatalf("find = %+v, %v, want %+v", got, err, file)
	}
}

// wantErr checks that Read and Find of path fail with want and don't name the path.
func wantErr(t *testing.T, path string, want error) {
	t.Helper()
	_, _, readErr := Read(ctx, path)
	_, findErr := Find(ctx, path)
	for call, err := range map[string]error{"read": readErr, "find": findErr} {
		if !errors.Is(err, want) {
			t.Errorf("%s = %v, want %v", call, err, want)
		} else if path != "" && strings.Contains(err.Error(), path) {
			t.Errorf("%s names the path: %v", call, err)
		}
	}
}

// entry is one component of a fake disk; link is what reading it as a link gives, "" = ENOENT.
type entry struct {
	mode os.FileMode
	link string
}

func (e entry) Name() string       { return "" }
func (e entry) Size() int64        { return 0 }
func (e entry) Mode() os.FileMode  { return e.mode }
func (e entry) ModTime() time.Time { return time.Time{} }
func (e entry) IsDir() bool        { return e.mode.IsDir() }
func (e entry) Sys() any           { return nil }

// fakeDisk has only these entries; asking for another path, or opening one other than file, fails the test.
func fakeDisk(t *testing.T, entries map[string]entry, file string) *disk {
	d := newDisk()
	d.lstat = func(path string) (os.FileInfo, error) {
		e, ok := entries[path]
		if !ok {
			t.Errorf("lstat of %s", path)
			return nil, os.ErrNotExist
		}
		return e, nil
	}
	d.readlink = func(path string) (string, error) {
		e, ok := entries[path]
		if !ok {
			t.Errorf("readlink of %s", path)
		}
		if e.link == "" {
			return "", &os.PathError{Op: "readlink", Path: path, Err: syscall.ENOENT}
		}
		return e.link, nil
	}
	d.open = func(path string) (*os.File, error) {
		if file == "" || path != file {
			t.Errorf("open of %s", path)
			return nil, os.ErrNotExist
		}
		return os.Open(path)
	}
	return d
}

func TestAFileGivesItsFinalPathSizeAndBytes(t *testing.T) {
	path := write(t, filepath.Join(tempDir(t), "Report.txt"), "hello")
	wantRead(t, path, path, "hello")
	wantRead(t, strings.ToUpper(path), path, "hello")
}

func TestPathsOffADriveAreRefused(t *testing.T) {
	for _, path := range []string{`\\server\x.pdf`, `\\?\C:\x.pdf`, `\\?\UNC\server\x.pdf`, `\\.\C:\x.pdf`, `x.pdf`,
		`C:x.pdf`, `C:\a.txt:b`, ``, `//server/x.pdf`, `\??\C:\x.pdf`, `\x.pdf`, "C:\\a\x00.txt"} {
		t.Run(path, func(t *testing.T) { wantErr(t, path, ErrRefused) })
	}
}

func TestAJunctionGivesThePathBehindIt(t *testing.T) {
	dir := tempDir(t)
	path := write(t, filepath.Join(dir, "real", "a.txt"), "hello")
	link := filepath.Join(dir, "link")
	command(t, "cmd", "/c", "mklink", "/J", link, filepath.Dir(path))
	wantRead(t, filepath.Join(link, "a.txt"), path, "hello")
}

func TestALinkToTheNetworkIsRefusedBeforeItIsFollowed(t *testing.T) {
	for _, to := range []string{`\\127.0.0.1\nope\x.pdf`, `//127.0.0.1/nope/x.pdf`, `\??\UNC\127.0.0.1\nope\x.pdf`,
		`\\?\UNC\127.0.0.1\nope\x.pdf`, `\\.\pipe\x`, `\\?\Volume{0a}\x.pdf`} {
		t.Run(to, func(t *testing.T) {
			d := fakeDisk(t, map[string]entry{
				`C:\docs`:       {mode: os.ModeDir},
				`C:\docs\x.pdf`: {mode: os.ModeSymlink, link: to},
			}, "")
			if _, _, err := d.file(ctx, `C:\docs\x.pdf`, true); !errors.Is(err, ErrRefused) {
				t.Fatalf("err = %v", err)
			}
		})
	}
}

func TestLinksThatPointAtEachOtherAreRefused(t *testing.T) {
	d := fakeDisk(t, map[string]entry{
		`C:\a`: {mode: os.ModeSymlink, link: `b`},
		`C:\b`: {mode: os.ModeSymlink, link: `\??\C:\a`},
	}, "")
	if _, _, err := d.file(ctx, `C:\a\x.pdf`, true); !errors.Is(err, ErrRefused) {
		t.Fatalf("err = %v", err)
	}
}

func TestAnIrregularComponentThatIsNoLinkIsPassedThrough(t *testing.T) {
	path := write(t, filepath.Join(tempDir(t), "cloud", "a.txt"), "hello")
	entries := map[string]entry{path: {}}
	for dir := filepath.Dir(path); len(dir) > 3; dir = filepath.Dir(dir) {
		entries[dir] = entry{mode: os.ModeDir}
	}
	entries[filepath.Dir(path)] = entry{mode: os.ModeIrregular}

	got, data, err := fakeDisk(t, entries, path).file(ctx, path, true)
	if err != nil || got != (File{Path: path, Size: 5}) || string(data) != "hello" {
		t.Fatalf("file = %+v, %q, %v", got, data, err)
	}
}

func TestAComponentThatMayHideALinkIsMissing(t *testing.T) {
	d := fakeDisk(t, map[string]entry{`C:\docs`: {mode: os.ModeIrregular}}, "")
	d.readlink = func(string) (string, error) { return "", windows.ERROR_ACCESS_DENIED }
	if _, _, err := d.file(ctx, `C:\docs\x.pdf`, true); !errors.Is(err, ErrMissing) {
		t.Fatalf("err = %v", err)
	}
}

func TestASubstDriveGivesTheRealPath(t *testing.T) {
	path := write(t, filepath.Join(tempDir(t), "a.txt"), "hello")
	used, err := windows.GetLogicalDrives()
	if err != nil {
		t.Fatal(err)
	}
	drive := ""
	for c := 'Z'; c > 'C' && drive == ""; c-- {
		if used&(1<<(c-'A')) == 0 {
			drive = string(c) + ":"
		}
	}
	if drive == "" {
		t.Skip("no free drive letter")
	}
	command(t, "subst", drive, filepath.Dir(path))
	t.Cleanup(func() { command(t, "subst", drive, "/D") })
	wantRead(t, drive+`\a.txt`, path, "hello")
}

func TestOnDrive(t *testing.T) {
	for name, c := range map[string]struct{ final, drive, root, want string }{
		"local":              {`\\?\C:\docs\a.pdf`, "C:", ``, `C:\docs\a.pdf`},
		"mapped":             {`\\?\UNC\srv\share\a.pdf`, "Z:", `\\?\UNC\srv\share`, `Z:\a.pdf`},
		"mapped, other case": {`\\?\UNC\SRV\Share\a.pdf`, "Z:", `\\?\UNC\srv\share\`, `Z:\a.pdf`},
		"a shorter share":    {`\\?\UNC\srv\share\a.pdf`, "Z:", `\\?\UNC\srv\sha`, ``},
		"another server":     {`\\?\UNC\srv\share\a.pdf`, "C:", `\\?\C:\`, ``},
		"no root":            {`\\?\UNC\srv\share\a.pdf`, "Z:", ``, ``},
	} {
		t.Run(name, func(t *testing.T) {
			if got, ok := onDrive(c.final, c.drive, c.root); got != c.want || ok != (c.want != "") {
				t.Fatalf("onDrive = %q, %v, want %q", got, ok, c.want)
			}
		})
	}
}

func TestAFolderAndAMissingFileAreMissing(t *testing.T) {
	dir := tempDir(t)
	wantErr(t, dir, ErrMissing)
	wantErr(t, filepath.Join(dir, "none.txt"), ErrMissing)
	wantErr(t, filepath.Join(dir, "none", "a.txt"), ErrMissing)
}

func TestAFileOverTheLimit(t *testing.T) {
	path := write(t, filepath.Join(tempDir(t), "big.pdf"), "")
	if err := os.Truncate(path, MaxSize+1); err != nil {
		t.Fatal(err)
	}
	want := File{Path: path, Size: MaxSize + 1}
	if got, err := Find(ctx, path); err != nil || got != want {
		t.Fatalf("find = %+v, %v", got, err)
	}
	if got, data, err := Read(ctx, path); !errors.Is(err, ErrTooLarge) || got != want || data != nil {
		t.Fatalf("read = %+v, %d bytes, %v", got, len(data), err)
	}
}

func TestAnOpenThatNeverAnswersEndsTheCall(t *testing.T) {
	path := write(t, filepath.Join(tempDir(t), "a.txt"), "hello")
	stuck, opened := make(chan struct{}), make(chan struct{}, atOnce+1)
	t.Cleanup(func() { close(stuck) })
	d := newDisk()
	d.timeout = 20 * time.Millisecond
	d.open = func(string) (*os.File, error) {
		opened <- struct{}{}
		<-stuck
		return nil, os.ErrNotExist
	}
	for range atOnce {
		if _, _, err := d.file(ctx, path, true); !errors.Is(err, ErrMissing) {
			t.Fatalf("err = %v", err)
		}
		select {
		case <-opened: // the call is stuck in open and keeps its slot
		case <-time.After(10 * time.Second):
			t.Fatal("open was never called")
		}
	}
	if _, _, err := d.file(ctx, path, true); !errors.Is(err, ErrMissing) {
		t.Fatalf("fifth: %v", err)
	}
	if len(opened) != 0 {
		t.Fatal("the fifth call opened the file")
	}

	d.timeout = time.Minute
	cancelled, cancel := context.WithCancel(ctx)
	time.AfterFunc(10*time.Millisecond, cancel)
	if _, _, err := d.file(cancelled, path, true); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled: %v", err)
	}
}

func TestReadGivesBytesPastOneBuffer(t *testing.T) {
	text := strings.Repeat("0123456789", 20_000)
	path := write(t, filepath.Join(tempDir(t), "a.txt"), text)
	if _, data, err := Read(ctx, path); err != nil || !bytes.Equal(data, []byte(text)) {
		t.Fatalf("read = %d bytes, %v", len(data), err)
	}
}
