// Package projects is what clients do with projects: groups of chats with shared instructions.
package projects

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/store"
)

const (
	maxNameRunes        = 80
	maxInstructionRunes = 4000
	lineBreaks          = "\n\r\v\f\u0085\u2028\u2029"
)

// ErrBadProject is a name or instructions outside the limits; the text of the error wrapping it names the field.
var ErrBadProject = errors.New("project")

// ErrNotFound is a project id with no project. It isn't store.ErrNotFound, which the API answers as a missing chat.
var ErrNotFound = errors.New("no project with that id")

// Chats deletes one chat with all that belongs to it; *chats.Service implements it.
type Chats interface {
	Delete(ctx context.Context, id string) error
}

// Files deletes the files of a deleted project; *attachments.Service implements it.
type Files interface {
	DeleteProject(ctx context.Context, projectID string) error
}

type Config struct {
	Store  *store.Store
	Chats  Chats
	Files  Files        // nil = no files
	Logger *slog.Logger // nil = discard
	// InstructionsChanged is called after a project got other instructions; nil = nobody to tell.
	InstructionsChanged func(projectID string)
}

// Service is safe for concurrent use.
type Service struct {
	c   Config
	log *slog.Logger
	// mu covers a check and the append that relies on it: that a name is free, or that the project is there.
	mu sync.Mutex
}

func New(c Config) *Service {
	log := c.Logger
	if log == nil {
		log = slog.New(slog.DiscardHandler)
	}
	return &Service{c: c, log: log}
}

// List is every project, newest first, with the log position.
func (s *Service) List(ctx context.Context) ([]store.ProjectRow, int64, error) {
	return s.c.Store.Projects(ctx)
}

// Get is one project, or ErrNotFound.
func (s *Service) Get(ctx context.Context, id string) (store.ProjectRow, int64, error) {
	p, seq, err := s.c.Store.Project(ctx, id)
	return p, seq, mapNotFound(err)
}

// Create makes a project without instructions. A name in use is store.ErrProjectExists.
func (s *Service) Create(ctx context.Context, name string) (store.ProjectRow, int64, error) {
	name, err := checkName(name)
	if err != nil {
		return store.ProjectRow{}, 0, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	id := store.NewID()
	if err := s.checkFree(ctx, name, id); err != nil {
		return store.ProjectRow{}, 0, err
	}
	return s.append(ctx, id, event.ProjectCreated{Name: name})
}

// Change is what Update changes; nil = unchanged.
type Change struct {
	Name, Instructions *string
}

// Update changes a project and returns it after. A change that changes nothing appends nothing.
func (s *Service) Update(ctx context.Context, id string, c Change) (store.ProjectRow, int64, error) {
	p, seq, instructed, err := s.update(ctx, id, c)
	// Told outside the mutex: whoever hears it may use the service.
	if err == nil && instructed && s.c.InstructionsChanged != nil {
		s.c.InstructionsChanged(id)
	}
	return p, seq, err
}

// update is Update under the mutex; instructed: the project got other instructions.
func (s *Service) update(ctx context.Context, id string, c Change) (p store.ProjectRow, seq int64, instructed bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, seq, err = s.Get(ctx, id)
	if err != nil {
		return store.ProjectRow{}, 0, false, err
	}
	next := event.ProjectUpdated{Name: p.Name, Instructions: p.Instructions}
	if c.Name != nil {
		if next.Name, err = checkName(*c.Name); err != nil {
			return store.ProjectRow{}, 0, false, err
		}
	}
	if c.Instructions != nil {
		next.Instructions = strings.TrimSpace(*c.Instructions)
		if utf8.RuneCountInString(next.Instructions) > maxInstructionRunes {
			return store.ProjectRow{}, 0, false, fmt.Errorf("%w: instructions must be at most 4,000 characters", ErrBadProject)
		}
	}
	instructed = next.Instructions != p.Instructions
	if next.Name == p.Name && !instructed {
		return p, seq, false, nil
	}
	if err := s.checkFree(ctx, next.Name, id); err != nil {
		return store.ProjectRow{}, 0, false, err
	}
	p, seq, err = s.append(ctx, id, next)
	return p, seq, instructed, err
}

// Delete deletes a project and all its chats, one by one as from the sidebar, then its files. When a chat fails, the
// project stays with the chats that are left, so the delete can be tried again. When the files fail, the delete stands:
// the clean-up of attachments removes them later.
func (s *Service) Delete(ctx context.Context, id string) error {
	if err := s.deleteChats(ctx, id); err != nil {
		return err
	}
	s.mu.Lock()
	err := s.c.Store.DeleteProject(ctx, id)
	s.mu.Unlock()
	if err != nil {
		return mapNotFound(err)
	}
	if s.c.Files != nil {
		if err := s.c.Files.DeleteProject(ctx, id); err != nil {
			s.log.Warn("delete project files", "project", id, "error", err)
		}
	}
	return nil
}

// deleteChats deletes the project's chats until none is left: one may be added while the others go.
func (s *Service) deleteChats(ctx context.Context, id string) error {
	handled := map[string]bool{}
	for {
		chats, err := s.c.Store.ProjectChats(ctx, id)
		if err != nil {
			return err
		}
		if len(chats) == 0 {
			return nil
		}
		for _, chatID := range chats {
			if handled[chatID] { // still there after its delete: asking again could go on forever
				return fmt.Errorf("delete project %s: chat %s is still there", id, chatID)
			}
			handled[chatID] = true
			if err := s.c.Chats.Delete(ctx, chatID); err != nil && !errors.Is(err, store.ErrNotFound) {
				s.log.Warn("delete a project's chat", "project", id, "chat", chatID, "error", err)
				return fmt.Errorf("delete chat %s: %w", chatID, err)
			}
		}
	}
}

// checkFree is store.ErrProjectExists when a project other than id has the name. The caller holds mu.
func (s *Service) checkFree(ctx context.Context, name, id string) error {
	other, err := s.c.Store.ProjectNamed(ctx, name)
	if err != nil {
		return err
	}
	if other != "" && other != id {
		return store.ErrProjectExists
	}
	return nil
}

// append writes p on the project's stream and returns the project after it.
func (s *Service) append(ctx context.Context, id string, p event.Payload) (store.ProjectRow, int64, error) {
	if _, err := s.c.Store.Log().Append(ctx, "project:"+id, p); err != nil {
		return store.ProjectRow{}, 0, err
	}
	return s.Get(ctx, id)
}

// checkName is name trimmed, or an error wrapping ErrBadProject.
func checkName(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > maxNameRunes || strings.ContainsAny(name, lineBreaks) {
		return "", fmt.Errorf("%w: name must be 1 to 80 characters on one line", ErrBadProject)
	}
	return name, nil
}

func mapNotFound(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return ErrNotFound
	}
	return err
}
