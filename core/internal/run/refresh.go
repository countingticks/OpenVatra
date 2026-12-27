package run

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/store"
)

const (
	refreshedChats = 32                    // how many chats follow a change, the most recently shown ones
	refreshDelay   = 50 * time.Millisecond // changes this close together are worked off in one pass
)

// shownChat is a chat whose numbers were given out, with what they were given out for.
type shownChat struct {
	id, model string
	size      modelSize
}

// changes is what changed since the last pass.
type changes struct {
	models, instructions bool
	projects, personas   map[string]bool
}

// refresher publishes the numbers of the chats shown lately again when something they depend on changes.
type refresher struct {
	pass sync.Mutex // held for a whole pass, so two never overlap and Close can wait for one

	// mu guards what is below. It is a leaf: never held over a call out of this file, but a timer's arming and stopping.
	mu     sync.Mutex
	shown  []shownChat // at most refreshedChats, the least recent first
	noted  changes
	stop   func() bool // of the armed timer; nil = none is armed
	closed bool
}

// ModelsChanged tells the engine that the size or vision of any model may have changed. Like the three below it
// returns at once, may be called from any goroutine and does nothing after Close.
func (e *Engine) ModelsChanged() { e.noteChange(func(c *changes) { c.models = true }) }

// InstructionsChanged tells the engine that the global instructions changed.
func (e *Engine) InstructionsChanged() { e.noteChange(func(c *changes) { c.instructions = true }) }

// ProjectChanged tells the engine that the project's instructions or files changed.
func (e *Engine) ProjectChanged(id string) {
	e.noteChange(func(c *changes) {
		if c.projects == nil {
			c.projects = map[string]bool{}
		}
		c.projects[id] = true
	})
}

// PersonaChanged tells the engine that the persona name was written or removed.
func (e *Engine) PersonaChanged(name string) {
	e.noteChange(func(c *changes) {
		if c.personas == nil {
			c.personas = map[string]bool{}
		}
		c.personas[name] = true
	})
}

func (e *Engine) noteChange(note func(*changes)) {
	r := &e.refresher
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.closed {
		return
	}
	note(&r.noted)
	if r.stop == nil {
		r.stop = e.c.DeltaTimer(refreshDelay, e.refresh)
	}
}

// refresh is one pass: it publishes the shown chats that what was noted touches, each once.
func (e *Engine) refresh() {
	r := &e.refresher
	r.pass.Lock()
	defer r.pass.Unlock()
	noted, shown := r.take()
	ctx := context.Background()
	sizes := map[string]*modelSize{} // nil = asking failed
	for _, chat := range slices.Backward(shown) {
		if r.isClosed() {
			return
		}
		touched, err := e.touches(ctx, noted, chat, sizes)
		if err == nil && touched {
			err = e.publishContext(ctx, chat.id, false)
		}
		switch {
		case errors.Is(err, store.ErrNotFound):
			r.forget(chat.id)
		case err != nil:
			e.log.Warn("chat context", "chat", chat.id, "err", err)
		}
	}
}

// touches reports whether chat's numbers can differ after noted. sizes keeps the models already asked for in this pass.
func (e *Engine) touches(ctx context.Context, noted changes, chat shownChat, sizes map[string]*modelSize) (bool, error) {
	if noted.instructions {
		return true, nil
	}
	if noted.models {
		now, asked := sizes[chat.model]
		if !asked {
			if size, err := e.modelSize(ctx, chat.model); err != nil {
				e.log.Warn("chat context", "model", chat.model, "err", err)
			} else {
				now = &size
			}
			sizes[chat.model] = now
		}
		if now != nil && *now != chat.size {
			return true, nil
		}
	}
	if len(noted.projects) == 0 && len(noted.personas) == 0 {
		return false, nil
	}
	row, _, err := e.c.Views.Chat(ctx, chat.id)
	if err != nil {
		return false, err
	}
	return noted.projects[row.ProjectID] || noted.personas[row.Options.Persona], nil
}

// take starts a pass: what was noted since the last one, and a copy of the shown chats.
func (r *refresher) take() (changes, []shownChat) {
	r.mu.Lock()
	defer r.mu.Unlock()
	noted := r.noted
	r.noted, r.stop = changes{}, nil
	return noted, slices.Clone(r.shown)
}

func (r *refresher) isClosed() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.closed
}

// note keeps what chat's numbers were given out for. recent: it is now the most recent one, and the least recent goes
// when there are too many; false = only a chat still kept is updated, in its place.
func (r *refresher) note(chat shownChat, recent bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	i := slices.IndexFunc(r.shown, func(c shownChat) bool { return c.id == chat.id })
	if !recent {
		if i >= 0 {
			r.shown[i] = chat
		}
		return
	}
	if i >= 0 {
		r.shown = slices.Delete(r.shown, i, i+1)
	} else if len(r.shown) == refreshedChats {
		r.shown = slices.Delete(r.shown, 0, 1)
	}
	r.shown = append(r.shown, chat)
}

func (r *refresher) forget(chatID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.shown = slices.DeleteFunc(r.shown, func(c shownChat) bool { return c.id == chatID })
}

// close ends the refresh: no pass starts after it, and one that is running has ended when it returns.
func (r *refresher) close() {
	r.mu.Lock()
	r.closed = true
	if r.stop != nil {
		r.stop()
		r.stop = nil
	}
	r.mu.Unlock()
	r.pass.Lock() // a pass that waits for its turn sees closed
	defer r.pass.Unlock()
}
