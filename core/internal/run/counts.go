package run

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"maps"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/sched"
	"github.com/countingticks/openvatra/core/internal/store"
)

// CountStore keeps token counts; *store.Store implements it.
type CountStore interface {
	TokenCounts(ctx context.Context, chatID string, f store.TokenFile, keys []store.CountKey) (map[store.CountKey]int, error)
	PutTokenCounts(ctx context.Context, chatID string, f store.TokenFile, counts map[store.CountKey]int) error
}

var _ CountStore = (*store.Store)(nil)

// waitingCounts is how many chats wait to be counted; one that falls out is counted when it is opened again.
const waitingCounts = 4

// counting reports whether counts are kept, and so whether anything is counted in the background.
func (e *Engine) counting() bool { return e.c.Counts != nil && e.c.Counter != nil }

// textKey is the key of a text's count.
func textKey(text string) store.CountKey {
	return countKey(store.CountText, sha256.Sum256([]byte(text)))
}

// imageKey is the key of an image's count in a prompt of the variant.
func imageKey(variant, id string) store.CountKey { return fieldsKey(store.CountImage, variant, id) }

// requestKey is the key of a request's count less its system text's: another day or other instructions change only the
// system message, and the rest of the prompt counts the same beside any of them.
func requestKey(variant string, req provider.Request) store.CountKey {
	fields := []string{variant, strconv.FormatBool(req.NoThinking), req.Effort}
	for _, m := range req.Messages[1:] {
		fields = append(fields, m.Role, strconv.Itoa(len(m.Parts)))
		for _, p := range m.Parts {
			fields = append(fields, strconv.Itoa(int(p.Kind)), p.Text, p.Ref)
		}
	}
	return fieldsKey(store.CountRequest, fields...)
}

// fieldsKey hashes each field with its length, so no two lists of fields give one key.
func fieldsKey(kind byte, fields ...string) store.CountKey {
	h := sha256.New()
	for _, f := range fields {
		h.Write(binary.LittleEndian.AppendUint64(nil, uint64(len(f))))
		io.WriteString(h, f)
	}
	return countKey(kind, [32]byte(h.Sum(nil)))
}

func countKey(kind byte, sum [32]byte) store.CountKey {
	k := store.CountKey{kind}
	copy(k[1:], sum[:])
	return k
}

// systemText is the text of req's system message, its first.
func systemText(req provider.Request) string { return req.Messages[0].Parts[0].Text }

// memoryCounts are the counts of temporary chats, which leave nothing on disk.
type memoryCounts struct {
	mu    sync.Mutex // a leaf
	chats map[string]map[store.TokenFile]map[store.CountKey]int
}

// put adds or replaces counts as store.PutTokenCounts does: only the present file of a model and its newest request stay.
func (m *memoryCounts) put(chatID string, f store.TokenFile, counts map[store.CountKey]int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.chats == nil {
		m.chats = map[string]map[store.TokenFile]map[store.CountKey]int{}
	}
	files := m.chats[chatID]
	if files == nil {
		files = map[store.TokenFile]map[store.CountKey]int{}
		m.chats[chatID] = files
	}
	maps.DeleteFunc(files, func(other store.TokenFile, _ map[store.CountKey]int) bool {
		return other.Model == f.Model && other != f
	})
	if files[f] == nil {
		files[f] = map[store.CountKey]int{}
	}
	isRequest := func(k store.CountKey, _ int) bool { return k[0] == store.CountRequest }
	for k, n := range counts {
		if isRequest(k, n) {
			maps.DeleteFunc(files[f], isRequest)
			break
		}
	}
	maps.Copy(files[f], counts)
}

// get is the counts of keys, and false when nothing of the chat is in memory.
func (m *memoryCounts) get(chatID string, f store.TokenFile, keys []store.CountKey) (map[store.CountKey]int, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	files, ok := m.chats[chatID]
	out := map[store.CountKey]int{}
	for _, k := range keys {
		if n, ok := files[f][k]; ok {
			out[k] = n
		}
	}
	return out, ok
}

func (m *memoryCounts) drop(chatID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.chats, chatID)
}

// unansweredTexts are the chats' texts that an unloaded model was asked for without an answer: they can't be counted, or
// the asking failed. Asking starts a program, so it isn't done again at every read of the chat. Only the loaded model,
// another file of it or another start of core gets such a text counted.
type unansweredTexts struct {
	mu    sync.Mutex // a leaf
	chats map[string]unanswered
}

// unanswered are one chat's, for the model file its numbers stand for.
type unanswered struct {
	file store.TokenFile
	keys map[store.CountKey]bool
}

func (u *unansweredTexts) add(chatID string, f store.TokenFile, texts []string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.chats == nil {
		u.chats = map[string]unanswered{}
	}
	chat, ok := u.chats[chatID]
	if !ok || chat.file != f {
		chat = unanswered{f, map[store.CountKey]bool{}}
		u.chats[chatID] = chat
	}
	for _, t := range texts {
		chat.keys[textKey(t)] = true
	}
}

func (u *unansweredTexts) has(chatID string, f store.TokenFile, text string) bool {
	u.mu.Lock()
	defer u.mu.Unlock()
	chat := u.chats[chatID]
	return chat.file == f && chat.keys[textKey(text)]
}

func (u *unansweredTexts) drop(chatID string) {
	u.mu.Lock()
	defer u.mu.Unlock()
	delete(u.chats, chatID)
}

// noteUnanswered adds texts to the chat's unanswered ones. store.ErrNotFound when the chat is gone.
func (e *Engine) noteUnanswered(ctx context.Context, chatID string, f store.TokenFile, texts []string) error {
	// Under the chat's lock, so nothing stays in memory of a chat that is deleted meanwhile.
	lock := e.contextLock(chatID)
	lock.Lock()
	defer lock.Unlock()
	if _, _, err := e.c.Views.Chat(ctx, chatID); err != nil {
		return err
	}
	e.unanswered.add(chatID, f, texts)
	return nil
}

// loadCounts is what was kept of keys.
func (e *Engine) loadCounts(ctx context.Context, chatID string, f store.TokenFile, keys []store.CountKey) (map[store.CountKey]int, error) {
	if counts, ok := e.memory.get(chatID, f, keys); ok {
		return counts, nil
	}
	return e.c.Counts.TokenCounts(ctx, chatID, f, keys)
}

// keepCounts keeps counts of the chat: a temporary one's in memory. store.ErrNotFound when the chat is gone. The caller
// holds no lock.
func (e *Engine) keepCounts(ctx context.Context, chatID string, f store.TokenFile, counts map[store.CountKey]int) error {
	// Under the chat's lock, so nothing stays in memory of a chat that is deleted meanwhile.
	lock := e.contextLock(chatID)
	lock.Lock()
	defer lock.Unlock()
	chat, _, err := e.c.Views.Chat(ctx, chatID)
	if err != nil {
		return err
	}
	if chat.Temporary {
		e.memory.put(chatID, f, counts)
		return nil
	}
	e.memory.drop(chatID) // it may have been temporary until now
	return e.c.Counts.PutTokenCounts(ctx, chatID, f, counts)
}

// countsTimeout bounds each round of counting before an answer; a var so tests can shorten it.
var countsTimeout = time.Second

// notCounted ends the counting of the step with one warning, or none when the run is being stopped.
func (e *Engine) notCounted(w *worker, st State, err error) {
	w.noCounts = true
	if w.ctx.Err() == nil {
		e.log.Warn("prompt not counted", "run", st.ID, "chat", st.ChatID, "err", err)
	}
}

// countInput puts into in.Counts what isn't there yet of in.Texts, and of its images when they can decide. What can't be
// counted in time stays an estimate; it never ends a run.
func (e *Engine) countInput(w *worker, lease sched.Lease, st State, model provider.Model, in *budget.Input, win budget.Window) {
	if e.c.Counter == nil {
		return
	}
	if in.Counts.Texts == nil {
		in.Counts.Texts, in.Counts.Images = map[string]int{}, map[string]int{}
	}
	ctx, cancel := context.WithTimeout(lease.Context(), countsTimeout)
	defer cancel()
	texts := slices.DeleteFunc(in.Texts(win), func(t string) bool { _, ok := in.Counts.Texts[t]; return ok })
	counts, err := e.countTexts(ctx, w, st, tokenFile(st.Model, model), texts)
	maps.Copy(in.Counts.Texts, counts)
	if err == nil {
		err = e.countInputImages(ctx, w, st, model, in, win)
	}
	if err != nil {
		e.notCounted(w, st, err)
	}
}

// countInputImages is countInput for the images. The kept counts are always used, but new ones take so long that they are
// asked for only when the plan could be another one with them.
func (e *Engine) countInputImages(ctx context.Context, w *worker, st State, model provider.Model, in *budget.Input, win budget.Window) error {
	if !in.Vision || !slices.ContainsFunc(in.Messages, func(m budget.Message) bool { return len(m.Images) > 0 }) {
		return nil
	}
	plan := budget.Assemble(*in, win)
	req := provider.Request{Model: st.Model, Messages: plan.Prompt}
	applyOptions(&req, w.options, model.Thinking, model.Sampling)
	p := plannedWith(plan, req, model)
	uncounted := func() []budget.Image {
		return slices.DeleteFunc(plan.Images(), func(img budget.Image) bool { _, ok := in.Counts.Images[img.ID]; return ok })
	}
	images := uncounted()
	if len(images) == 0 {
		return nil
	}
	keep := e.counting() && p.file.ModTime != 0
	warn := func(err error) {
		if w.ctx.Err() == nil {
			e.log.Warn("token counts", "chat", st.ChatID, "model", st.Model, "err", err)
		}
	}
	if keep {
		keys := make([]store.CountKey, len(images))
		for i, img := range images {
			keys[i] = imageKey(p.variant, img.ID)
		}
		kept, err := e.loadCounts(w.ctx, st.ChatID, p.file, keys)
		if err != nil {
			warn(err)
		}
		for i, img := range images {
			if n, ok := kept[keys[i]]; ok {
				in.Counts.Images[img.ID] = n
			}
		}
		if len(kept) > 0 {
			images, plan = uncounted(), budget.Assemble(*in, win)
		}
	}
	if w.noCounts || plan.Verdict == budget.Send && plan.Tokens+len(images)*(largeImage-budget.ImageTokens) <= win.Trigger {
		return nil
	}
	return e.countImages(ctx, p, images, func(img budget.Image, tokens int) {
		in.Counts.Images[img.ID] = tokens
		if keep {
			if err := e.keepCounts(w.ctx, st.ChatID, p.file, map[store.CountKey]int{imageKey(p.variant, img.ID): tokens}); err != nil {
				warn(err)
			}
		}
	})
}

// largeImage is the most an uncounted image is expected to take: Qwen counts 2,916 for one of 2000×1500.
const largeImage = 4096

// countTexts is what the run's loaded model counts of texts, those that aren't kept yet; they are kept then. A text that
// can't be counted is missing, and with an error or worker.noCounts all that weren't kept are. The time ctx has is for the
// counter alone.
func (e *Engine) countTexts(ctx context.Context, w *worker, st State, f store.TokenFile, texts []string) (map[string]int, error) {
	counts := map[string]int{}
	keep := e.counting() && f.ModTime != 0
	warn := func(err error) {
		if w.ctx.Err() == nil {
			e.log.Warn("token counts", "chat", st.ChatID, "model", st.Model, "err", err)
		}
	}
	if keep {
		keys := make([]store.CountKey, len(texts))
		for i, t := range texts {
			keys[i] = textKey(t)
		}
		kept, err := e.loadCounts(w.ctx, st.ChatID, f, keys)
		if err != nil {
			warn(err)
		}
		for i, t := range texts {
			if n, ok := kept[keys[i]]; ok {
				counts[t] = n
			}
		}
	}
	missing := slices.DeleteFunc(slices.Clone(texts), func(t string) bool { _, ok := counts[t]; return ok })
	if len(missing) == 0 || w.noCounts {
		return counts, nil
	}
	// It was loaded for the run. If it went since, the run doesn't wait for a count without it.
	if !e.c.Counter.Ready(st.Model) {
		return counts, provider.ErrNotLoaded
	}
	found, err := e.c.Counter.CountTexts(ctx, st.Model, missing)
	if err != nil {
		return counts, err
	}
	fresh := map[store.CountKey]int{}
	for i, t := range missing {
		if found[i] != provider.Uncounted {
			counts[t], fresh[textKey(t)] = found[i], found[i]
		}
	}
	if keep {
		if err := e.keepCounts(w.ctx, st.ChatID, f, fresh); err != nil {
			warn(err)
		}
	}
	return counts, nil
}

// keptCounts is what was counted of a prompt.
type keptCounts struct {
	budget.Counts
	request bool // the request's count is kept; Total needs the system text's too
	missing bool // something of it isn't counted yet and could be
}

// kept is what was counted of p. The messages' texts are only read while the whole prompt isn't counted.
func (e *Engine) kept(ctx context.Context, chatID string, p planned) (keptCounts, error) {
	c := keptCounts{Counts: budget.Counts{Texts: map[string]int{}, Images: map[string]int{}}}
	maps.Copy(c.Texts, p.blocks)
	if !e.counting() || p.file.ModTime == 0 {
		return c, nil
	}
	texts, images, request := slices.Concat(p.plan.Texts(), p.files), p.plan.Images(), requestKey(p.variant, p.request)
	keys := []store.CountKey{request}
	for _, t := range texts {
		keys = append(keys, textKey(t))
	}
	for _, img := range images {
		keys = append(keys, imageKey(p.variant, img.ID))
	}
	kept, err := e.loadCounts(ctx, chatID, p.file, keys)
	if err != nil {
		return c, err
	}
	for i, t := range texts {
		if n, ok := kept[keys[1+i]]; ok {
			c.Texts[t] = n
		}
		if _, ok := c.Texts[t]; !ok {
			c.missing = true
		}
	}
	for i, img := range images {
		n, ok := kept[keys[1+len(texts)+i]]
		if !ok {
			c.missing = true
			continue
		}
		c.Images[img.ID] = n
	}
	rest, counted := kept[request]
	system, ok := c.Texts[systemText(p.request)]
	c.request, c.Rest = counted, rest
	if counted && ok {
		c.Total = rest + system
		return c, nil
	}
	c.missing = true

	texts = p.plan.MessageTexts()
	keys = keys[:0]
	for _, t := range texts {
		keys = append(keys, textKey(t))
	}
	if kept, err = e.loadCounts(ctx, chatID, p.file, keys); err != nil {
		return c, err
	}
	for i, t := range texts {
		if n, ok := kept[keys[i]]; ok {
			c.Texts[t] = n
		}
	}
	return c, nil
}

// countQueue is the chats whose next prompt waits to be counted. One goroutine takes the newest first; it runs only
// while there are any.
type countQueue struct {
	ctx    context.Context // ended by close
	cancel context.CancelFunc

	mu    sync.Mutex // a leaf
	chats []string   // the oldest first, each once, at most waitingCounts
	done  chan struct{}
}

// next takes the newest chat; false ends the goroutine.
func (q *countQueue) next() (string, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	n := len(q.chats)
	if n == 0 {
		q.done = nil
		return "", false
	}
	id := q.chats[n-1]
	q.chats = q.chats[:n-1]
	return id, true
}

func (q *countQueue) remove(chatID string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.chats = slices.DeleteFunc(q.chats, func(id string) bool { return id == chatID })
}

// close drops what waits, now and later, ends the count under way and returns what to wait for; nil = nothing.
func (q *countQueue) close() chan struct{} {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.cancel()
	q.chats = nil
	return q.done
}

// queueCount has the chat's next prompt counted. It never waits, and the caller may hold any lock.
func (e *Engine) queueCount(chatID string) {
	q := &e.counts
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.ctx.Err() != nil {
		return
	}
	q.chats = append(slices.DeleteFunc(q.chats, func(id string) bool { return id == chatID }), chatID)
	if len(q.chats) > waitingCounts {
		q.chats = slices.Delete(q.chats, 0, 1)
	}
	if q.done == nil {
		q.done = make(chan struct{})
		go e.countChats(q.done)
	}
}

func (e *Engine) countChats(done chan struct{}) {
	defer close(done)
	for {
		id, ok := e.counts.next()
		if !ok {
			return
		}
		e.countChat(e.counts.ctx, id)
	}
}

// countChat counts what isn't kept yet of the chat's prompt, keeps it and publishes the chat's numbers once when there
// was something.
//
// A count can change the prompt it was made for: a file is then whole, or searched. That prompt is counted too, but no
// third one.
func (e *Engine) countChat(ctx context.Context, chatID string) {
	model := ""
	gone := false // the chat was deleted meanwhile
	failed := func(err error) {
		gone = gone || errors.Is(err, store.ErrNotFound)
		// Not worth a line: the chat went, the model was unloaded, or the engine closes.
		if !gone && ctx.Err() == nil && !errors.Is(err, provider.ErrNotLoaded) {
			e.log.Warn("context not counted", "chat", chatID, "model", model, "err", err)
		}
	}
	over := func() bool { return gone || ctx.Err() != nil }
	// next is the prompt the chat's numbers stand for now.
	next := func() (planned, bool) {
		chat, _, err := e.c.Views.Chat(ctx, chatID)
		if err != nil {
			failed(err)
			return planned{}, false
		}
		model = chat.Model
		p, _, err := e.promptOf(ctx, chat)
		if err != nil {
			failed(err)
			return planned{}, false
		}
		model = p.request.Model
		return p, true
	}

	p, ok := next()
	if !ok {
		return
	}
	fresh := e.countPrompt(ctx, chatID, p, failed, over)
	if fresh && len(p.files) > 0 && !over() {
		again, ok := next()
		if ok && requestKey(again.variant, again.request) != requestKey(p.variant, p.request) {
			e.countPrompt(ctx, chatID, again, failed, over)
		}
	}
	if fresh && !over() {
		if err := e.publishContext(ctx, chatID, false); err != nil {
			failed(err)
		}
	}
}

// countPrompt counts what isn't kept yet of p and keeps it; it reports whether there was something. For a model that isn't
// loaded that is the texts alone, all in one call. It holds no lock over a call to the counter. An error goes to failed and
// ends only the step it is in; over reports that nothing is left to do.
func (e *Engine) countPrompt(ctx context.Context, chatID string, p planned, failed func(error), over func() bool) (fresh bool) {
	model := p.request.Model
	c, err := e.kept(ctx, chatID, p)
	if err != nil {
		failed(err)
		return false
	}
	if !c.missing {
		return false
	}
	ready := e.c.Counter.Ready(model)
	if !ready {
		e.refresher.setReady(chatID, false)
	}

	keep := func(counts map[store.CountKey]int) {
		if len(counts) == 0 {
			return
		}
		if err := e.keepCounts(ctx, chatID, p.file, counts); err != nil {
			failed(err)
			return
		}
		fresh = true
	}
	asked := map[string]bool{}
	count := func(texts []string) {
		texts = slices.DeleteFunc(texts, func(t string) bool {
			_, counted := c.Texts[t]
			skip := counted || asked[t] || !ready && e.unanswered.has(chatID, p.file, t)
			asked[t] = true
			return skip
		})
		if len(texts) == 0 {
			return
		}
		found, err := e.c.Counter.CountTexts(ctx, model, texts)
		if err != nil {
			failed(err)
			// ErrNotLoaded: nothing was started, so asking again costs nothing.
			if !ready && !over() && !errors.Is(err, provider.ErrNotLoaded) {
				if err := e.noteUnanswered(ctx, chatID, p.file, texts); err != nil {
					failed(err)
				}
			}
			return
		}
		counts := map[store.CountKey]int{}
		var without []string
		for i, t := range texts {
			if found[i] == provider.Uncounted {
				without = append(without, t)
				continue
			}
			c.Texts[t], counts[textKey(t)] = found[i], found[i]
		}
		if !ready && len(without) > 0 {
			if err := e.noteUnanswered(ctx, chatID, p.file, without); err != nil {
				failed(err)
				return
			}
		}
		keep(counts)
	}

	texts := slices.Concat(p.plan.Texts(), p.files)
	if !ready && !c.request { // the request can't be counted now, so the messages' texts are needed too
		texts = append(texts, p.plan.MessageTexts()...)
	}
	count(texts)
	if over() {
		return fresh
	}
	// A request is kept without its system text, so without that one's count there is no total.
	system, whole := c.Texts[systemText(p.request)]
	if whole && !c.request {
		total, err := e.c.Counter.CountRequest(ctx, p.request)
		if whole = err == nil; whole {
			keep(map[store.CountKey]int{requestKey(p.variant, p.request): total - system})
		} else {
			failed(err)
		}
	}
	if !whole && !c.request && !over() {
		count(p.plan.MessageTexts())
	}
	if over() {
		return fresh
	}
	images := slices.DeleteFunc(p.plan.Images(), func(img budget.Image) bool { _, ok := c.Images[img.ID]; return ok })
	if err := e.countImages(ctx, p, images, func(img budget.Image, tokens int) {
		keep(map[store.CountKey]int{imageKey(p.variant, img.ID): tokens})
	}); err != nil {
		failed(err)
	}
	return fresh
}

// countImages counts each image as what it adds to a prompt of one word, and gives each count to keep at once. An image
// that can't be counted doesn't stop the others.
func (e *Engine) countImages(ctx context.Context, p planned, images []budget.Image, keep func(img budget.Image, tokens int)) error {
	if len(images) == 0 {
		return nil
	}
	word := provider.Part{Kind: provider.PartText, Text: "image"}
	ask := func(parts ...provider.Part) (int, error) {
		req := p.request
		req.Messages = []provider.Message{{Role: "user", Parts: parts}}
		return e.c.Counter.CountRequest(ctx, req)
	}
	without, err := ask(word)
	if err != nil {
		return err
	}
	var errs []error
	for _, img := range images {
		with, err := ask(provider.Part{Kind: provider.PartImage, Ref: img.ID, Text: img.Name}, word)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if err != nil {
			errs = append(errs, err)
			continue
		}
		keep(img, with-without)
	}
	return errors.Join(errs...)
}
