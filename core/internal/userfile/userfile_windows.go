package userfile

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"

	"golang.org/x/sys/windows"
)

const (
	// maxLinks is how many links one path may go through, so links in a circle end.
	maxLinks = 40
	// verbatim before a drive path keeps Windows from reading it as anything but a file's name (NUL, COM1, a dot or a
	// space at the end).
	verbatim = `\\?\`
)

// disk is the file system; the tests replace its calls. Each call gets a drive path, X:\….
type disk struct {
	limits
	lstat    func(path string) (os.FileInfo, error)
	readlink func(path string) (string, error)
	open     func(path string) (*os.File, error)
}

var system = newDisk()

func newDisk() *disk {
	return &disk{
		limits:   limits{timeout: Timeout, slots: make(chan struct{}, atOnce)},
		lstat:    func(path string) (os.FileInfo, error) { return os.Lstat(verbatim + path) },
		readlink: func(path string) (string, error) { return os.Readlink(verbatim + path) },
		open:     openFile,
	}
}

func (d *disk) file(ctx context.Context, path string, read bool) (File, []byte, error) {
	path, err := drivePath(path)
	if err != nil {
		return File{}, nil, err
	}
	return d.run(ctx, func() (File, []byte, error) { return d.load(path, read) })
}

func (d *disk) load(path string, read bool) (File, []byte, error) {
	path, err := d.follow(path)
	if err != nil {
		return File{}, nil, err
	}
	f, err := d.open(path)
	if err != nil {
		return File{}, nil, ErrMissing
	}
	defer f.Close()
	size, err := regularSize(f)
	if err != nil {
		return File{}, nil, err
	}
	final, err := finalPath(windows.Handle(f.Fd()))
	if err != nil {
		return File{}, nil, ErrMissing
	}
	found, ok := onDrive(final, "", "")
	if !ok {
		// Not on a local drive: a mapped one keeps its letter when the file is below the drive's own root.
		root, err := driveRoot(path[:2])
		if err != nil {
			return File{}, nil, ErrMissing
		}
		if found, ok = onDrive(final, path[:2], root); !ok {
			return File{}, nil, ErrRefused
		}
	}
	file := File{Path: found, Size: size}
	if !read {
		return file, nil, nil
	}
	if size > MaxSize {
		return file, nil, ErrTooLarge
	}
	var data bytes.Buffer
	data.Grow(int(size) + bytes.MinRead)
	if _, err := data.ReadFrom(io.LimitReader(f, MaxSize+1)); err != nil {
		return File{}, nil, ErrMissing
	}
	file.Size = int64(data.Len())
	if file.Size > MaxSize {
		return file, nil, ErrTooLarge
	}
	return file, data.Bytes(), nil
}

// drivePath cleans path and accepts it only as X:\…, without a stream or a NUL.
func drivePath(path string) (string, error) {
	path = filepath.Clean(path)
	if len(path) < 3 || !isLetter(path[0]) || path[1:3] != `:\` || strings.ContainsAny(path[3:], ":\x00") {
		return "", ErrRefused
	}
	return path, nil
}

func isLetter(c byte) bool { return c|0x20 >= 'a' && c|0x20 <= 'z' }

// follow answers path with every link in it replaced by its target. Each target is checked before anything under it is
// asked for: Windows, following the link itself, would connect to a server it names.
func (d *disk) follow(path string) (string, error) {
	for links := 0; ; links++ {
		next, linked, err := d.followFirst(path)
		if err != nil || !linked {
			return path, err
		}
		if links == maxLinks {
			return "", ErrRefused
		}
		path = next
	}
}

// followFirst replaces the first link in path; linked is false when it has none.
func (d *disk) followFirst(path string) (next string, linked bool, err error) {
	parent, rest := path[:3], path[3:]
	for rest != "" {
		name, tail, _ := strings.Cut(rest, `\`)
		at := filepath.Join(parent, name)
		info, err := d.lstat(at)
		if err != nil {
			return "", false, ErrMissing
		}
		if info.Mode()&(os.ModeSymlink|os.ModeIrregular) != 0 {
			to, err := d.readlink(at)
			if err == nil {
				if to, err = target(parent, to); err != nil {
					return "", false, err
				}
				return filepath.Join(to, tail), true, nil
			}
			// ENOENT is os.Readlink's answer for a reparse point that is no link, such as a cloud folder. Any other
			// failure may hide a link, which opening the path would follow.
			if info.Mode()&os.ModeSymlink != 0 || !errors.Is(err, syscall.ENOENT) {
				return "", false, ErrMissing
			}
		}
		parent, rest = at, tail
	}
	return path, false, nil
}

// target is where a link in the folder parent leads, as a drive path.
func target(parent, to string) (string, error) {
	to = filepath.FromSlash(to)
	switch {
	case strings.HasPrefix(to, `\??\`):
		return drivePath(to[len(`\??\`):])
	case strings.HasPrefix(to, `\\`):
		return "", ErrRefused
	case strings.HasPrefix(to, `\`): // from the root of the link's own drive
		return drivePath(parent[:2] + to)
	case len(to) > 1 && to[1] == ':':
		return drivePath(to)
	default:
		return drivePath(parent + `\` + to)
	}
}

// onDrive turns a final path, \\?\…, into a drive path: \\?\X:\… is one already; one below root, the final path of the
// asked drive's root, is put on that drive (a mapped drive or subst).
func onDrive(final, drive, root string) (string, bool) {
	if rest, ok := strings.CutPrefix(final, verbatim); ok && len(rest) >= 3 && isLetter(rest[0]) && rest[1:3] == `:\` {
		return rest, true
	}
	if root == "" {
		return "", false
	}
	root = strings.TrimSuffix(root, `\`) + `\`
	if len(final) < len(root) || !strings.EqualFold(final[:len(root)], root) {
		return "", false
	}
	return drive + `\` + final[len(root):], true
}

func openFile(path string) (*os.File, error) {
	h, err := createFile(path, windows.GENERIC_READ, windows.FILE_ATTRIBUTE_NORMAL)
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(h), "user file"), nil
}

func createFile(path string, access, flags uint32) (windows.Handle, error) {
	name, err := windows.UTF16PtrFromString(verbatim + path)
	if err != nil {
		return windows.InvalidHandle, err
	}
	return windows.CreateFile(name, access, windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE|windows.FILE_SHARE_DELETE,
		nil, windows.OPEN_EXISTING, flags, 0)
}

// regularSize is the size of an open file; a folder or a device is ErrMissing. os.File.Stat would call a file in a cloud
// folder irregular.
func regularSize(f *os.File) (int64, error) {
	h := windows.Handle(f.Fd())
	if kind, err := windows.GetFileType(h); err != nil || kind != windows.FILE_TYPE_DISK {
		return 0, ErrMissing
	}
	var info windows.ByHandleFileInformation
	if err := windows.GetFileInformationByHandle(h, &info); err != nil ||
		info.FileAttributes&windows.FILE_ATTRIBUTE_DIRECTORY != 0 {
		return 0, ErrMissing
	}
	return int64(info.FileSizeHigh)<<32 | int64(info.FileSizeLow), nil
}

// driveRoot is the final path of the root of drive, "X:".
func driveRoot(drive string) (string, error) {
	h, err := createFile(drive+`\`, 0, windows.FILE_FLAG_BACKUP_SEMANTICS)
	if err != nil {
		return "", err
	}
	defer windows.CloseHandle(h)
	return finalPath(h)
}

func finalPath(h windows.Handle) (string, error) {
	buf := make([]uint16, windows.MAX_PATH)
	for {
		n, err := windows.GetFinalPathNameByHandle(h, &buf[0], uint32(len(buf)), 0)
		if err != nil {
			return "", err
		}
		if int(n) < len(buf) {
			return windows.UTF16ToString(buf[:n]), nil
		}
		buf = make([]uint16, n+1)
	}
}
