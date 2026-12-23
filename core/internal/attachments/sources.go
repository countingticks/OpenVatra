package attachments

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"path/filepath"
	"strings"

	"github.com/countingticks/openvatra/core/internal/store"
	"github.com/countingticks/openvatra/core/internal/userfile"
)

var (
	// ErrSourceMissing is a file that isn't at its place, or whose place can't be used.
	ErrSourceMissing = errors.New("the file isn't where it was")
	// ErrSourceChanged is a file that isn't the one that was attached any more.
	ErrSourceChanged = errors.New("the file was changed")
	// ErrSourceTooLarge is a file too large to open.
	ErrSourceTooLarge = errors.New("the file is too large to open")
)

// Source is a file on the user's disk: one that was attached, or one opened from the panel.
type Source struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Path  string `json:"path" doc:"where the file is; empty when that isn't known"`
	State string `json:"state" enum:"ok,moved,changed" doc:"by path and size only; the content is checked in full when it is read"`
}

// place is where a file should be. An opened file has no size or hash: reading it again shows what it is now.
type place struct {
	name, path string // path "" = not known
	opened     bool
	size       int64
	sha256     string
}

// LinkSource remembers that the attachment is the file at path, when that file has this SHA-256. Nothing is stored
// otherwise.
func (s *Service) LinkSource(ctx context.Context, id, path, sha256 string) error {
	row, err := s.row(ctx, id)
	if err != nil {
		return err
	}
	if row.Kind == "image" {
		return ErrNotFound
	}
	f, data, err := userfile.Read(ctx, path)
	if err != nil {
		return sourceError(err)
	}
	if hashOf(data) != sha256 {
		return ErrSourceChanged
	}
	err = s.store.PutSource(ctx, store.SourceRow{AttachmentID: id, Path: f.Path, Size: f.Size, SHA256: sha256})
	if errors.Is(err, store.ErrNotFound) { // deleted while its file was read
		return ErrNotFound
	}
	return err
}

// OpenSource registers a file the user picked and answers its id, which lasts as long as the Service. The same file
// keeps its id.
func (s *Service) OpenSource(ctx context.Context, path string) (Source, error) {
	f, err := userfile.Find(ctx, path)
	if err != nil {
		return Source{}, sourceError(err)
	}
	name := filepath.Base(f.Path)
	if !Attachable(name) {
		return Source{}, ErrType
	}
	limit := int64(MaxSize)
	if isPDF(name) {
		limit = userfile.MaxSize
	}
	if f.Size > limit {
		return Source{}, ErrSourceTooLarge
	}
	return Source{ID: s.openedID(f.Path), Name: name, Path: f.Path, State: "ok"}, nil
}

// openedID is the id of the opened file at path, a new one the first time.
func (s *Service) openedID(path string) string {
	s.openedMu.Lock()
	defer s.openedMu.Unlock()
	for id, p := range s.opened {
		if strings.EqualFold(p, path) {
			return id
		}
	}
	id := store.NewID()
	s.opened[id] = path
	return id
}

// Source tells where a file is and whether it still seems to be the same, without reading it.
func (s *Service) Source(ctx context.Context, id string) (Source, error) {
	p, err := s.place(ctx, id)
	if err != nil {
		return Source{}, err
	}
	out := Source{ID: id, Name: p.name, Path: p.path, State: "ok"}
	f, err := p.find(ctx)
	switch {
	case errors.Is(err, ErrSourceMissing):
		out.State = "moved"
	case err != nil:
		return Source{}, err
	case !p.opened && f.Size != p.size:
		out.State = "changed"
	}
	return out, nil
}

// SourceContent reads the file again: a PDF's bytes, any other file's text. An attached file is answered only while it
// is the one that was attached.
func (s *Service) SourceContent(ctx context.Context, id string) (mime string, data []byte, err error) {
	p, err := s.place(ctx, id)
	if err != nil {
		return "", nil, err
	}
	_, data, err = p.read(ctx)
	if err != nil {
		return "", nil, err
	}
	if isPDF(p.name) {
		return mimePDF, data, nil
	}
	ex, err := Extract(p.name, data, "")
	if err != nil {
		return "", nil, err
	}
	return mimeText, []byte(ex.Text), nil
}

// VerifiedSource answers the file's path after the checks of SourceContent; an opened file only has to be there.
func (s *Service) VerifiedSource(ctx context.Context, id string) (path string, err error) {
	p, err := s.place(ctx, id)
	if err != nil {
		return "", err
	}
	var f userfile.File
	if p.opened {
		f, err = p.find(ctx)
	} else {
		f, _, err = p.read(ctx)
	}
	return f.Path, err
}

// place looks up an opened file or an attachment; an unknown id, or an image, is ErrNotFound.
func (s *Service) place(ctx context.Context, id string) (place, error) {
	s.openedMu.Lock()
	path, opened := s.opened[id]
	s.openedMu.Unlock()
	if opened {
		return place{name: filepath.Base(path), path: path, opened: true}, nil
	}
	row, err := s.row(ctx, id)
	if err != nil {
		return place{}, err
	}
	if row.Kind == "image" {
		return place{}, ErrNotFound
	}
	src, err := s.store.Source(ctx, id)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return place{}, err
	}
	return place{name: row.Name, path: src.Path, size: src.Size, sha256: src.SHA256}, nil
}

// find opens the file where it should be; ErrSourceMissing also when a link now leads somewhere else.
func (p place) find(ctx context.Context) (userfile.File, error) {
	if p.path == "" {
		return userfile.File{}, ErrSourceMissing
	}
	f, err := userfile.Find(ctx, p.path)
	if err != nil {
		return userfile.File{}, sourceError(err)
	}
	if !strings.EqualFold(f.Path, p.path) {
		return userfile.File{}, ErrSourceMissing
	}
	return f, nil
}

// read is find with the file's bytes, and for an attachment the check that they are the ones attached.
func (p place) read(ctx context.Context) (userfile.File, []byte, error) {
	if p.path == "" {
		return userfile.File{}, nil, ErrSourceMissing
	}
	f, data, err := userfile.Read(ctx, p.path)
	tooLarge := errors.Is(err, userfile.ErrTooLarge)
	switch {
	case err != nil && !tooLarge:
		return userfile.File{}, nil, sourceError(err)
	case !strings.EqualFold(f.Path, p.path):
		return userfile.File{}, nil, ErrSourceMissing
	case !p.opened && (f.Size != p.size || hashOf(data) != p.sha256):
		return userfile.File{}, nil, ErrSourceChanged
	case tooLarge:
		return userfile.File{}, nil, ErrSourceTooLarge
	}
	return f, data, nil
}

// copySource gives a branch's copy of an attachment the place of the original, if it has one.
func (s *Service) copySource(ctx context.Context, from, to string) error {
	src, err := s.store.Source(ctx, from)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	src.AttachmentID = to
	return s.store.PutSource(ctx, src)
}

func sourceError(err error) error {
	switch {
	case errors.Is(err, userfile.ErrRefused), errors.Is(err, userfile.ErrMissing):
		return ErrSourceMissing
	case errors.Is(err, userfile.ErrTooLarge):
		return ErrSourceTooLarge
	default:
		return err
	}
}

func hashOf(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}
