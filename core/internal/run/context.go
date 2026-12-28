package run

import (
	"context"
	"errors"
	"fmt"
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
	system       string // the profile's prompt with given after it
	given        string // what the user added: the instructions with their heading, then the project's file names; "" = nothing
	instructions string // the part of given that is the user's instructions, its leading blank line included; "" = none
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

// planned is a prompt with what its counts are kept under.
type planned struct {
	plan    budget.Plan
	request provider.Request // of its Prompt, with the chat's options applied: the template counts them too
	file    store.TokenFile  // ModTime 0 = the model is unknown, so nothing is counted
	variant string           // provider.Model.Variant
	blocks  map[string]int   // the counts of its blocks by their text, for a prompt that is sent; nil = none
	files   []string         // Input.FileTexts of the plan; nil for a prompt that is being answered
}

func plannedWith(plan budget.Plan, req provider.Request, model provider.Model) planned {
	return planned{plan: plan, request: req, variant: model.Variant, file: tokenFile(req.Model, model)}
}

func tokenFile(id string, model provider.Model) store.TokenFile {
	return store.TokenFile{Model: id, Bytes: model.FileBytes, ModTime: model.FileModTime}
}

// setPlan keeps the prompt that is being answered. It ends with the answer, before the chat's context is published
// again.
func (e *Engine) setPlan(chatID string, p planned) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	e.plans[chatID] = p
}

func (e *Engine) dropPlan(chatID string) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	delete(e.plans, chatID)
}

func (e *Engine) planOf(chatID string) (planned, bool) {
	e.plansMu.Lock()
	defer e.plansMu.Unlock()
	p, ok := e.plans[chatID]
	return p, ok
}

// ContextUse is the size of the chat's next prompt, where its tokens go, and its model's context size.
type ContextUse struct {
	Rev         int64 // grows with every reading of a chat's numbers: of two, the higher is the newer
	Used, Size  int
	Parts       budget.PromptParts
	Estimated   []string // the numbers that are estimates or hold one (see budget.Measured); never nil
	AnswerRoom  int      // budget.Window.AnswerRoom of Size
	SummariseAt int      // budget.Window.Trigger of Size: the same for every chat, though the last two turns may pass it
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
// While a prompt is answered it is that prompt, as it was planned. Otherwise it holds every input, queued ones
// included. The numbers are the kept counts, with estimates for what isn't counted yet; that is then counted in the
// background, and published. A model no longer installed gives size 0.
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
	file    string // which file it is and its variant: the counts of another one don't hold; "" = unknown
}

// readModel is the model id and its size; an unknown or refused one is the zero Model.
func (e *Engine) readModel(ctx context.Context, id string) (provider.Model, modelSize, error) {
	model, err := e.c.Model(ctx, id)
	var refused *provider.RefusedError
	switch {
	case errors.Is(err, provider.ErrUnknownModel), errors.As(err, &refused):
		return provider.Model{}, modelSize{}, nil // an unknown model sees nothing
	case err != nil:
		return provider.Model{}, modelSize{}, err
	}
	size := modelSize{context: sizeOf(model), vision: model.Vision}
	if model.FileModTime != 0 {
		size.file = fmt.Sprintf("%d %d %s", model.FileBytes, model.FileModTime, model.Variant)
	}
	return model, size, nil
}

// promptOf is the prompt the chat's numbers stand for: the one being answered, else the next one.
func (e *Engine) promptOf(ctx context.Context, chat store.ChatRow) (planned, modelSize, error) {
	model, size, err := e.readModel(ctx, chat.Model)
	if err != nil {
		return planned{}, modelSize{}, err
	}
	if sent, ok := e.planOf(chat.ID); ok {
		return sent, size, nil
	}
	p, ok := e.c.Profiles.Get(chat.Profile)
	if !ok {
		p, _ = e.c.Profiles.Get(DefaultProfile)
	}
	fixed, _, _, err := e.fixedOf(ctx, chat, p)
	if err != nil {
		return planned{}, modelSize{}, err
	}
	in, err := e.input(ctx, State{ChatID: chat.ID, Model: chat.Model}, fixed, size.vision)
	if err != nil {
		return planned{}, modelSize{}, err
	}
	window := size.context
	if window == 0 {
		window = defaultContextSize
	}
	win := budget.NewWindow(window)
	files := in.FileTexts(win)
	if in.Counts, err = e.fileCounts(ctx, chat, model, in, files); err != nil && ctx.Err() == nil {
		e.log.Warn("token counts not read", "chat", chat.ID, "model", chat.Model, "err", err)
	}
	plan := budget.Assemble(in, win)
	req := provider.Request{Model: chat.Model, Messages: plan.Prompt}
	applyOptions(&req, chat.Options, model.Thinking, model.Sampling)
	next := plannedWith(plan, req, model)
	next.files = files
	return next, size, nil
}

// fileCounts is what is kept of the counts that decide which files are whole: of files, in's FileTexts, and of the last
// message's images. The next send goes by the same, so a file is whole here exactly when it is whole there.
func (e *Engine) fileCounts(ctx context.Context, chat store.ChatRow, model provider.Model, in budget.Input, files []string) (budget.Counts, error) {
	file := tokenFile(chat.Model, model)
	if len(files) == 0 || !e.counting() || file.ModTime == 0 {
		return budget.Counts{}, nil
	}
	var images []budget.Image
	if in.Vision {
		images = in.Messages[len(in.Messages)-1].Images
	}
	keys := make([]store.CountKey, 0, len(files)+len(images))
	for _, t := range files {
		keys = append(keys, textKey(t))
	}
	for _, img := range images {
		keys = append(keys, imageKey(model.Variant, img.ID))
	}
	kept, err := e.loadCounts(ctx, chat.ID, file, keys)
	if err != nil {
		return budget.Counts{}, err
	}
	counts := budget.Counts{Texts: map[string]int{}, Images: map[string]int{}}
	for i, t := range files {
		if n, ok := kept[keys[i]]; ok {
			counts.Texts[t] = n
		}
	}
	for i, img := range images {
		if n, ok := kept[keys[len(files)+i]]; ok {
			counts.Images[img.ID] = n
		}
	}
	return counts, nil
}

// readContext is ContextUse for a caller that holds the chat's contextLock. A read that fails uses up its rev. recent:
// the chat becomes the most recent of those a change publishes again (see refresher.note), and what isn't counted of
// its prompt is queued. Only a reading the user or the chat caused is recent, never one that a count or a change made:
// a count must not start the next one.
func (e *Engine) readContext(ctx context.Context, chatID string, recent bool) (ContextUse, error) {
	rev := e.nextRev()
	chat, _, err := e.c.Views.Chat(ctx, chatID)
	if err != nil {
		return ContextUse{}, err
	}
	if !chat.Temporary {
		e.memory.drop(chatID) // of a chat that was temporary until now
	}
	p, size, err := e.promptOf(ctx, chat)
	if err != nil {
		return ContextUse{}, err
	}
	counts, err := e.kept(ctx, chatID, p)
	if err != nil && ctx.Err() == nil {
		e.log.Warn("token counts not read", "chat", chatID, "model", p.file.Model, "err", err)
	}
	m := p.plan.Measure(counts.Counts)
	e.refresher.note(shownChat{id: chatID, model: chat.Model, size: size, estimated: len(m.Estimated) > 0,
		ready: recent && e.counting() && e.c.Counter.Ready(chat.Model)}, recent)
	if recent && counts.missing {
		e.queueCount(chatID)
	}
	win := budget.NewWindow(size.context)
	return ContextUse{Rev: rev, Used: m.Tokens, Size: size.context, Parts: m.Parts, Estimated: m.Estimated,
		AnswerRoom: win.AnswerRoom, SummariseAt: win.Trigger}, nil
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
		Parts: event.ChatContextParts(use.Parts), Estimated: use.Estimated,
		AnswerRoom: use.AnswerRoom, SummariseAt: use.SummariseAt})
	return nil
}
