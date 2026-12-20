package llamacpp

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/engine"
)

const (
	// minDiskFree is the free disk space below which nothing is saved.
	minDiskFree = 20 << 30
	// maxWrittenPerDay is the most bytes saved in one day, so the cache never wears the disk (decision 126).
	maxWrittenPerDay = 20 << 30
	// maxAge is how long a file may go unused.
	maxAge = 30 * 24 * time.Hour
)

const (
	cacheExt   = ".bin"
	partialExt = ".tmp"
	dayFormat  = "2006-01-02"
)

// diskCache is the folder of saved prompt caches: <dir>/<model folder>/<chat file>.bin. llama-server writes a file as
// .tmp and commit gives it its final name. Safe for concurrent use.
type diskCache struct {
	dir      string
	limit    func() int64
	diskFree func(dir string) (uint64, error)
	now      func() time.Time
	log      *slog.Logger
	perDay   int64 // maxWrittenPerDay; a test lowers it

	mu         sync.Mutex
	forgotten  map[string]struct{} // cacheName of each deleted chat's key
	written    writtenToday
	refusedDay string // the day the daily limit was last logged
	warned     bool   // written.json could not be written, and the log says so
}

// writtenToday is written.json: how many bytes were saved on day.
type writtenToday struct {
	Day   string `json:"day"`
	Bytes int64  `json:"bytes"`
}

// newDiskCache also clears what an earlier run left: unfinished files, empty model folders and files over the limits.
func newDiskCache(dir string, limit func() int64, diskFree func(dir string) (uint64, error),
	now func() time.Time, log *slog.Logger) *diskCache {
	d := &diskCache{dir: dir, limit: limit, diskFree: diskFree, now: now, log: log, perDay: maxWrittenPerDay,
		forgotten: map[string]struct{}{}}
	if b, err := os.ReadFile(d.writtenPath()); err == nil {
		if json.Unmarshal(b, &d.written) != nil || d.written.Bytes < 0 {
			d.written = writtenToday{}
		}
	}
	for _, folder := range d.folders() {
		for _, f := range filesIn(folder, partialExt) {
			d.remove(filepath.Join(folder, f.Name()))
		}
		// Only an empty folder can be removed this way. Never done later: a running server may write to its folder.
		os.Remove(folder)
	}
	d.trim()
	return d
}

// folder makes the folder for the files of spec's model and returns its full path. llama-server can't tell that a
// file came from another model, so whatever changes what the file means changes the name (decision 119).
func (d *diskCache) folder(spec engine.Spec, engineName string) (string, error) {
	info, err := os.Stat(spec.Path)
	if err != nil {
		return "", err
	}
	name := hashed(strings.Join([]string{
		spec.Model, spec.Path, strconv.FormatInt(spec.Shape.FileBytes, 10),
		strconv.FormatInt(info.ModTime().UnixNano(), 10), strings.Join(spec.Args, "\x01"), engineName,
	}, "\x00"), 16)
	folder, err := filepath.Abs(filepath.Join(d.dir, name))
	if err != nil {
		return "", err
	}
	return folder, os.MkdirAll(folder, 0o700)
}

// file is the full path of key's file in folder.
func (d *diskCache) file(folder, key string) string {
	return filepath.Join(folder, cacheName(key)+cacheExt)
}

// partial is file while it is being written.
func (d *diskCache) partial(folder, key string) string {
	return filepath.Join(folder, cacheName(key)+partialExt)
}

// size is the size of key's file; 0 = no file.
func (d *diskCache) size(folder, key string) int64 {
	info, err := os.Stat(d.file(folder, key))
	if err != nil {
		return 0
	}
	return info.Size()
}

// mayStore reports whether a file of about bytes may be written for key now.
func (d *diskCache) mayStore(key string, bytes int64) bool {
	if d.limit() <= 0 {
		return false
	}
	if d.diskFree != nil {
		if free, err := d.diskFree(d.dir); err == nil && free < minDiskFree {
			return false
		}
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.isForgotten(key) {
		return false
	}
	today, written := d.now().Format(dayFormat), int64(0)
	if d.written.Day == today {
		written = d.written.Bytes
	}
	if written+bytes <= d.perDay {
		return true
	}
	if d.refusedDay != today {
		d.refusedDay = today
		d.log.Info("prompt cache daily limit reached", "written", written)
	}
	return false
}

// commit gives the file llama-server has just written for key its final name and applies the limits. kept is false
// when the file is already gone again: its chat was deleted, or it alone is over the limit.
func (d *diskCache) commit(folder, key string) (kept bool, err error) {
	partial, file := d.partial(folder, key), d.file(folder, key)
	f, err := os.OpenFile(partial, os.O_WRONLY, 0)
	if err != nil {
		return false, err
	}
	if info, err := f.Stat(); err == nil {
		d.addWritten(info.Size())
	}
	// llama-server doesn't flush, so a power cut after the rename could leave a full-length file with wrong content
	// (decision 127). Outside the lock: a large file can take seconds.
	if err := errors.Join(f.Sync(), f.Close()); err != nil {
		d.remove(partial)
		return false, err
	}

	d.mu.Lock()
	defer d.mu.Unlock()
	if d.isForgotten(key) {
		d.remove(partial)
		return false, nil
	}
	if err := os.Rename(partial, file); err != nil {
		d.remove(partial)
		return false, err
	}
	d.trimLocked()
	return d.size(folder, key) > 0, nil
}

// discard removes what a failed save left of key's file; an older file stays.
func (d *diskCache) discard(folder, key string) { d.remove(d.partial(folder, key)) }

// touch counts key's file as used now.
func (d *diskCache) touch(folder, key string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	file := d.file(folder, key)
	if d.isForgotten(key) {
		d.remove(file) // Windows refused forget's delete while llama-server was reading the file
		return
	}
	now := d.now()
	if err := os.Chtimes(file, now, now); err != nil {
		d.log.Debug("prompt cache file not marked as used", "err", err)
	}
}

// drop removes key's file.
func (d *diskCache) drop(folder, key string) { d.remove(d.file(folder, key)) }

// forget removes key's files of every model and refuses to keep another one while core runs.
func (d *diskCache) forget(key string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.forgotten[cacheName(key)] = struct{}{}
	for _, folder := range d.folders() {
		d.remove(d.file(folder, key))
		d.remove(d.partial(folder, key))
	}
}

// trim removes the files unused for maxAge, then the ones unused longest until the rest fit the limit.
func (d *diskCache) trim() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.trimLocked()
}

func (d *diskCache) trimLocked() {
	type entry struct {
		path string
		size int64
		used time.Time
	}
	var kept []entry
	var total int64
	now := d.now()
	for _, folder := range d.folders() {
		for _, f := range filesIn(folder, cacheExt) {
			info, err := f.Info()
			if err != nil {
				continue // gone meanwhile
			}
			e := entry{filepath.Join(folder, f.Name()), info.Size(), info.ModTime()}
			_, forgotten := d.forgotten[strings.TrimSuffix(f.Name(), cacheExt)]
			if (forgotten || now.Sub(e.used) > maxAge) && d.remove(e.path) {
				continue
			}
			kept = append(kept, e)
			total += e.size
		}
	}
	slices.SortFunc(kept, func(a, b entry) int { return cmp.Or(a.used.Compare(b.used), cmp.Compare(a.path, b.path)) })
	limit := max(d.limit(), 0)
	for _, e := range kept {
		if total <= limit && limit > 0 {
			return
		}
		if d.remove(e.path) {
			total -= e.size
		}
	}
}

// addWritten counts bytes as written today, also across restarts.
func (d *diskCache) addWritten(bytes int64) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if today := d.now().Format(dayFormat); d.written.Day != today {
		d.written = writtenToday{Day: today}
	}
	d.written.Bytes += bytes
	b, _ := json.Marshal(d.written)
	partial := d.writtenPath() + partialExt
	err := os.WriteFile(partial, b, 0o600)
	if err == nil {
		err = os.Rename(partial, d.writtenPath())
	}
	if err != nil && !d.warned {
		d.warned = true
		d.log.Warn("prompt cache daily count not saved", "err", err)
	}
}

func (d *diskCache) writtenPath() string { return filepath.Join(d.dir, "written.json") }

// isForgotten: the caller holds d.mu.
func (d *diskCache) isForgotten(key string) bool {
	_, ok := d.forgotten[cacheName(key)]
	return ok
}

// folders are the model folders' paths; none when dir doesn't exist.
func (d *diskCache) folders() []string {
	entries, _ := os.ReadDir(d.dir)
	var out []string
	for _, e := range entries {
		if e.IsDir() {
			out = append(out, filepath.Join(d.dir, e.Name()))
		}
	}
	return out
}

// remove deletes path and reports whether it is gone.
func (d *diskCache) remove(path string) bool {
	err := os.Remove(path)
	if err == nil || errors.Is(err, fs.ErrNotExist) {
		return true
	}
	d.log.Debug("prompt cache file not removed", "err", err)
	return false
}

// filesIn lists folder's files that end in ext.
func filesIn(folder, ext string) []fs.DirEntry {
	entries, _ := os.ReadDir(folder)
	return slices.DeleteFunc(entries, func(e fs.DirEntry) bool { return e.IsDir() || filepath.Ext(e.Name()) != ext })
}

// cacheName is a chat's file name without its extension. A hash, because a key may hold anything.
func cacheName(key string) string { return hashed(key, 32) }

// hashed is the first digits hex digits of text's SHA-256.
func hashed(text string, digits int) string {
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])[:digits]
}
