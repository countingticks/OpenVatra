package main

import (
	"sync"

	"github.com/countingticks/openvatra/core/internal/config"
	"github.com/countingticks/openvatra/core/internal/engine/llamaserver"
	"github.com/countingticks/openvatra/core/internal/models"
	"github.com/countingticks/openvatra/core/internal/provider/llamacpp"
)

// servingEmbedding is the embedding model that serves, kept in memory: the provider asks for it under its
// slot lock (EmbeddingModel), where a folder walk would hold every request up. Every model list and every change of
// the provider's settings update it.
type servingEmbedding struct {
	mu sync.Mutex
	id string
	// room is the VRAM in bytes its server takes, 0 without one.
	room int64
}

// Get is the stored id; it does no I/O.
func (e *servingEmbedding) Get() string {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.id
}

// Update stores the embedding model that serves under c among found: the chosen one if it is an embedding model, else
// the first one by id (Automatic), else "".
func (e *servingEmbedding) Update(c llamacpp.Resolved, found []models.Model) {
	id := models.ResolveEmbedding(found, c.EmbeddingModel)
	var room int64
	for _, m := range found {
		if id != "" && m.ID == id {
			room = llamaserver.EmbeddingRoom(m.Shape)
		}
	}
	e.mu.Lock()
	e.id, e.room = id, room
	e.mu.Unlock()
}

// KeepRoom is c with the embedding server's room added to the VRAM a chat model leaves free. Without it the two together
// fill the GPU: answers crawl and the driver gives up (decision 325). At most a quarter of the GPU's totalBytes: a large
// embedding model must not push the chat model out. For planning only; the user's own setting is what c had.
func (e *servingEmbedding) KeepRoom(c llamacpp.Resolved, totalBytes uint64) llamacpp.Resolved {
	e.mu.Lock()
	room := e.room
	e.mu.Unlock()
	c.VRAMHeadroomMiB += int(min(room, int64(totalBytes/4)) >> 20)
	return c
}

// Refresh lists c's models folder and updates the id from it; a folder that can't be listed leaves no embedding model.
func (e *servingEmbedding) Refresh(c llamacpp.Resolved) {
	found, err := models.Discover(c.ModelsDir)
	if err != nil {
		found = nil
	}
	e.Update(c, found)
}

// refreshEmbeddingOnChange refreshes emb after every change of the provider's section: a new choice or models folder
// can change which embedding model serves.
func refreshEmbeddingOnChange(cfg *config.Store, resolve func() llamacpp.Resolved, emb *servingEmbedding) (cancel func()) {
	return cfg.Subscribe(func(section string, _ int) {
		if section == llamacpp.ID {
			emb.Refresh(resolve())
		}
	})
}
