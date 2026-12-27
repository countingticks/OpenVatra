package run

import (
	"context"
	"errors"
	"hash/fnv"
	"sync"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/profile"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/store"
)

// fixedPart is the fixed part of a chat's prompts.
type fixedPart struct {
	system string // the profile's prompt with given after it
	given  string // what the user added: the instructions with their heading, then the project's file names; "" = nothing
}

// fixedOf is the fixed part of chat's prompts under p, as everything it is made of is now. missing: the chat's
// persona can't be used. A project that is gone is the zero one and adds nothing.
func (e *Engine) fixedOf(ctx context.Context, chat store.ChatRow, p profile.Profile) (part fixedPart,
	project store.ProjectRow, missing bool, err error) {
	files := ""
	if chat.ProjectID != "" {
		project, _, err = e.c.Views.Project(ctx, chat.ProjectID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return fixedPart{}, store.ProjectRow{}, false, err
		}
		if project.ID != "" && e.c.Files != nil {
			listed, err := e.c.Files.ProjectFiles(ctx, project.ID)
			if err != nil {
				return fixedPart{}, store.ProjectRow{}, false, err
			}
			files = projectNames(listed)
		}
	}
	global, persona := "", ""
	if e.c.Instructions != nil {
		global = e.c.Instructions()
	}
	if name := chat.Options.Persona; name != "" && e.c.Persona != nil {
		var ok bool
		persona, ok = e.c.Persona(name)
		missing = !ok
	}
	part = fixedPrompt(p.SystemPrompt(e.now()), global, project.Instructions, persona, chat.Options.Instructions, files)
	return part, project, missing, nil
}

// sentPlan is the size of a prompt that is being answered. It ends with the answer, before the chat's context is
// published again.
type sentPlan struct {
	tokens  int
	parts   budget.Parts
	counted bool // its blocks hold the model's own counts
}

func (e *Engine) setPlan(chatID string, p budget.Plan, counted bool) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	e.plans[chatID] = sentPlan{tokens: p.Tokens, parts: p.Parts, counted: counted}
}

func (e *Engine) dropPlan(chatID string) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	delete(e.plans, chatID)
}

func (e *Engine) planOf(chatID string) (sentPlan, bool) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	p, ok := e.plans[chatID]
	return p, ok
}

// ContextUse is the size of the chat's next prompt, where its tokens go, and its model's context size.
type ContextUse struct {
	Rev        int64 // grows with every reading of a chat's numbers: of two, the higher is the newer
	Used, Size int
	Parts      budget.Parts
	Estimated  []string // the numbers that are estimates or hold one (see estimatesOf); never nil
}

// estimatesOf names, in the contract's order, the numbers above 0 that are estimates or hold one. searchCounted: the
// web results hold the model's own count. messages is what is left of used, so it is never exact while another is not.
func estimatesOf(used int, parts budget.Parts, searchCounted bool) []string {
	search := parts.Search
	if searchCounted {
		search = 0
	}
	names := []string{}
	for _, n := range []struct {
		name   string
		tokens int
	}{{"used", used}, {"system", parts.System}, {"messages", parts.Messages}, {"search", search}, {"files", parts.Files}} {
		if n.tokens > 0 {
			names = append(names, n.name)
		}
	}
	return names
}

// contextLock is the lock held while the chat's numbers are read and published. Two chats may share one.
func (e *Engine) contextLock(chatID string) *sync.Mutex {
	h := fnv.New32a()
	h.Write([]byte(chatID))
	return &e.contextLocks[h.Sum32()%uint32(len(e.contextLocks))]
}

// nextRev is the time in milliseconds, or one more than the last rev when that is higher, so it also grows over a
// restart.
func (e *Engine) nextRev() int64 {
	e.revMu.Lock()
	defer e.revMu.Unlock()
	e.rev = max(e.now().UnixMilli(), e.rev+1)
	return e.rev
}

// ContextUse is how many tokens the chat's next prompt is expected to take, and its model's context size.
//
// While a prompt is answered it is that prompt, as it was planned. Otherwise every input is counted, queued ones
// included, and the fixed part is estimated: counting it would load the model. A model no longer installed gives size 0.
func (e *Engine) ContextUse(ctx context.Context, chatID string) (ContextUse, error) {
	lock := e.contextLock(chatID)
	lock.Lock()
	defer lock.Unlock()
	return e.readContext(ctx, chatID, true)
}

// modelSize is what a chat's numbers take from its model.
type modelSize struct {
	context int // 0 = the model is unknown or refused
	vision  bool
}

func (e *Engine) modelSize(ctx context.Context, id string) (modelSize, error) {
	model, err := e.c.Model(ctx, id)
	var refused *provider.RefusedError
	switch {
	case errors.Is(err, provider.ErrUnknownModel), errors.As(err, &refused):
		return modelSize{}, nil // an unknown model sees nothing
	case err != nil:
		return modelSize{}, err
	case model.Context == 0:
		return modelSize{context: defaultContextSize, vision: model.Vision}, nil
	}
	return modelSize{context: model.Context, vision: model.Vision}, nil
}

// readContext is ContextUse for a caller that holds the chat's contextLock. A read that fails uses up its rev. recent:
// the chat becomes the most recent of those a change publishes again (see refresher.note).
func (e *Engine) readContext(ctx context.Context, chatID string, recent bool) (use ContextUse, err error) {
	rev := e.nextRev()
	chat, _, err := e.c.Views.Chat(ctx, chatID)
	if err != nil {
		return ContextUse{}, err
	}
	p, ok := e.c.Profiles.Get(chat.Profile)
	if !ok {
		p, _ = e.c.Profiles.Get(DefaultProfile)
	}
	size, err := e.modelSize(ctx, chat.Model)
	if err != nil {
		return ContextUse{}, err
	}
	defer func() {
		if err == nil {
			e.refresher.note(shownChat{id: chatID, model: chat.Model, size: size}, recent)
		}
	}()
	if sent, ok := e.planOf(chatID); ok {
		return ContextUse{Rev: rev, Used: sent.tokens, Size: size.context, Parts: sent.parts,
			Estimated: estimatesOf(sent.tokens, sent.parts, sent.counted)}, nil
	}
	fixed, _, _, err := e.fixedOf(ctx, chat, p)
	if err != nil {
		return ContextUse{}, err
	}
	in, err := e.input(ctx, State{ChatID: chatID, Model: chat.Model}, fixed, size.vision)
	if err != nil {
		return ContextUse{}, err
	}
	window := size.context
	if window == 0 {
		window = defaultContextSize
	}
	plan := budget.Assemble(in, budget.NewWindow(window))
	return ContextUse{Rev: rev, Used: plan.Tokens, Size: size.context, Parts: plan.Parts,
		Estimated: estimatesOf(plan.Tokens, plan.Parts, false)}, nil
}

// PublishContext publishes the chat's ContextUse as a retained chat.context. A caller calls it right after an append
// that changes what the chat's next prompt holds, when a prompt is sent, or after a load, which can change the size,
// with no engine lock held.
// A chat deleted meanwhile publishes nothing.
func (e *Engine) PublishContext(ctx context.Context, chatID string) {
	err := e.publishContext(context.WithoutCancel(ctx), chatID, true)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		e.log.Warn("chat context", "chat", chatID, "err", err)
	}
}

// publishContext reads and publishes the chat's numbers under its contextLock; recent as in readContext.
func (e *Engine) publishContext(ctx context.Context, chatID string, recent bool) error {
	lock := e.contextLock(chatID)
	lock.Lock()
	defer lock.Unlock()
	use, err := e.readContext(ctx, chatID, recent)
	if err != nil {
		return err
	}
	e.c.Log.Publish("chat:"+chatID, event.ChatContext{ChatID: chatID, Rev: use.Rev, Used: use.Used, Size: use.Size,
		Parts: event.ChatContextParts{System: use.Parts.System, Messages: use.Parts.Messages,
			MessageCount: use.Parts.MessageCount, Search: use.Parts.Search, Files: use.Parts.Files},
		Estimated: use.Estimated})
	return nil
}
