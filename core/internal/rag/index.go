package rag

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/passages"
	"github.com/countingticks/openvatra/core/internal/provider"
	"github.com/countingticks/openvatra/core/internal/store"
)

const (
	// splitVersion is stored with every vector: raise it whenever passages.Split or the embedded text changes.
	splitVersion = 1
	// batchSize is how many passages one Embed call carries.
	batchSize = 16
	// defaultMaxBytes is IndexConfig.MaxBytes when it is 0.
	defaultMaxBytes = 64 << 20

	// rrfK flattens the reciprocal rank 1/(rrfK+place), so being in both rankings counts more than leading one.
	rrfK = 60
	// minCosine is how close to the query a passage has to be to match without its words.
	minCosine = 0.45
	// minFallbackCosine is how close the best passage has to be for the best ones to match when none does by itself: a
	// question in another language scores lower, but still above a message that is not about the files.
	minFallbackCosine = 0.32
	// fallbackPassages is how many match then.
	fallbackPassages = 12
	// queryTimeout bounds the query's Embed call, loading the model included.
	queryTimeout = 15 * time.Second
)

// errModelChanged ends a file whose embedding model stopped serving: the provider embeds with whichever model serves,
// so the vectors after a change belong to another model than the ones before it.
var errModelChanged = errors.New("the embedding model changed")

// Vectors is where an Index keeps its vectors; *store.Store implements it.
type Vectors interface {
	RagVectors(ctx context.Context, docID, model string, split int) ([]store.RagVector, error)
	PutRagVectors(ctx context.Context, docID, model string, split int, rows []store.RagVector) error
	CopyRagVectors(ctx context.Context, ids map[string]string) error
}

var _ Vectors = (*store.Store)(nil)

// IndexConfig sets up an Index.
type IndexConfig struct {
	Embed    provider.Embedder
	Model    func() string // the embedding model that serves; "" = none
	Store    Vectors
	Publish  func(event.AttachmentIndexing)
	Logger   *slog.Logger  // nil = discard
	MaxBytes int64         // vectors kept in memory; 0 = 64 MiB
	LinkWait time.Duration // the most Link waits for the files' vectors, and then for the Unstored docs'; 0 = 60 s
}

// Index computes the embedding vectors of files in the background, one file at a time, and keeps them.
type Index struct {
	c      IndexConfig
	ctx    context.Context
	cancel context.CancelFunc
	wake   chan struct{} // holds one signal: the queue may have a file
	done   chan struct{} // closed when the worker has ended

	mu      sync.Mutex // never held during Embed, a store call or Publish
	closed  bool
	queue   []Doc
	current *job
	files   map[string]*vectors // by doc id
	uses    int64               // counts uses of files, to order them by the last one
	failed  map[string]bool     // by doc id: the last try ended in an error; not kept over a restart
	// held are the files a Pending asked for, by doc id, with its ctx: they stay in memory until their Rank, or until
	// that ctx ends and no Rank comes.
	held    map[string]context.Context
	waiters map[*waiter]struct{}
}

// job is one file being indexed. Only the worker touches it, except what Index.mu guards.
type job struct {
	doc         Doc
	ctx         context.Context
	cancel      context.CancelFunc
	removed     bool // guarded by Index.mu
	model       string
	done, total int       // written by the worker under Index.mu, which it doesn't need to read them
	released    []*waiter // had only this file left; the worker wakes them after the file's last event
}

// waiter is one Wait: the files it still waits for, and done, closed when there are none left.
type waiter struct {
	left map[string]bool
	done chan struct{}
}

// vectors is what memory holds of one file.
type vectors struct {
	model   string
	byOrd   [][]float32 // nil = not embedded yet, empty = the model refused the passage
	missing int
	bytes   int64
	used    int64 // Index.uses at the last use
}

// NewIndex starts the worker; Close stops it.
func NewIndex(c IndexConfig) *Index {
	if c.Logger == nil {
		c.Logger = slog.New(slog.DiscardHandler)
	}
	if c.MaxBytes == 0 {
		c.MaxBytes = defaultMaxBytes
	}
	if c.LinkWait == 0 {
		c.LinkWait = defaultLinkWait
	}
	x := &Index{c: c, wake: make(chan struct{}, 1), done: make(chan struct{}), files: map[string]*vectors{},
		failed: map[string]bool{}, held: map[string]context.Context{}, waiters: map[*waiter]struct{}{}}
	x.ctx, x.cancel = context.WithCancel(context.Background())
	go x.work()
	return x
}

// Ensure queues doc unless its vectors are complete. It never waits for the model or the disk.
func (x *Index) Ensure(doc Doc) {
	model := x.c.Model()
	if model == "" {
		return
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.closed || x.indexing(doc.ID) || x.complete(doc.ID, model) {
		return
	}
	x.enqueue(doc)
}

// Work is what the Index has to do for a file.
type Work struct {
	State       string // "waiting", "indexing", "failed"; "" = nothing to do or not known
	Done, Total int    // while indexing
}

// Work is the state of each id, in order.
func (x *Index) Work(ids []string) []Work {
	out := make([]Work, len(ids))
	if x.c.Model() == "" {
		return out
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	waiting := map[string]bool{}
	for _, d := range x.queue {
		waiting[d.ID] = true
	}
	for i, id := range ids {
		switch {
		case x.indexing(id):
			out[i] = Work{State: "indexing", Done: x.current.done, Total: x.current.total}
		case waiting[id]:
			out[i].State = "waiting"
		case x.failed[id]:
			out[i].State = "failed"
		}
	}
	return out
}

// indexing reports whether the worker is on the file. x.mu is held.
func (x *Index) indexing(id string) bool {
	return x.current != nil && x.current.doc.ID == id && !x.current.removed
}

// complete reports whether memory has all of model's vectors of the file, which counts as a use. x.mu is held.
func (x *Index) complete(id, model string) bool {
	f := x.files[id]
	if f == nil || f.model != model || f.missing > 0 {
		return false
	}
	x.use(f)
	return true
}

// enqueue queues doc once. x.mu is held.
func (x *Index) enqueue(doc Doc) {
	if slices.ContainsFunc(x.queue, func(d Doc) bool { return d.ID == doc.ID }) {
		return
	}
	delete(x.failed, doc.ID)
	x.queue = append(x.queue, doc)
	select {
	case x.wake <- struct{}{}:
	default:
	}
}

// Pending queues what is missing and reports whether any of docs is still to be indexed. Vectors complete in the store
// are read into memory here.
func (x *Index) Pending(ctx context.Context, docs []Doc) bool {
	model := x.c.Model()
	if model == "" {
		return false
	}
	x.mu.Lock()
	if x.closed {
		x.mu.Unlock()
		return false
	}
	for _, d := range docs { // all of them first, so reading one in can't push out another
		x.held[d.ID] = ctx
	}
	x.mu.Unlock()

	pending := false
	for _, d := range docs {
		p, err := x.pending(ctx, d, model)
		if err != nil && ctx.Err() == nil {
			x.c.Logger.Error("read file vectors", "id", d.ID, "err", err)
		}
		pending = pending || p
	}
	return pending
}

// pending is Pending for one file.
func (x *Index) pending(ctx context.Context, doc Doc, model string) (bool, error) {
	x.mu.Lock()
	indexing, complete := x.indexing(doc.ID), x.complete(doc.ID, model)
	x.mu.Unlock()
	if indexing || complete {
		return indexing, nil
	}
	total := len(split(0, doc))
	rows, err := x.stored(ctx, doc.ID, model, total)
	if err != nil {
		return false, err
	}

	x.mu.Lock()
	defer x.mu.Unlock()
	switch { // the worker may have got to the file during the read
	case x.closed, x.complete(doc.ID, model):
		return false, nil
	case x.indexing(doc.ID):
		return true, nil
	case len(rows) < total:
		x.enqueue(doc)
		return true, nil
	}
	f := newVectors(model, total)
	f.put(rows)
	x.files[doc.ID] = f
	delete(x.failed, doc.ID)
	x.use(f)
	x.evict()
	return false, nil
}

// Wait returns when none of docs is queued or being indexed any more, finished or failed, or when ctx ends.
func (x *Index) Wait(ctx context.Context, docs []Doc) {
	w := &waiter{left: map[string]bool{}, done: make(chan struct{})}
	x.mu.Lock()
	var first, rest []Doc
	for _, d := range x.queue {
		if slices.ContainsFunc(docs, func(o Doc) bool { return o.ID == d.ID }) {
			w.left[d.ID] = true
			first = append(first, d)
		} else {
			rest = append(rest, d)
		}
	}
	x.queue = append(first, rest...)
	for _, d := range docs {
		if x.indexing(d.ID) {
			w.left[d.ID] = true
		}
	}
	if len(w.left) == 0 {
		x.mu.Unlock()
		return
	}
	x.waiters[w] = struct{}{}
	x.mu.Unlock()

	select {
	case <-w.done:
	case <-ctx.Done():
		x.mu.Lock()
		delete(x.waiters, w)
		x.mu.Unlock()
	}
}

// over takes the file off every waiter and returns those with nothing left, for the caller to wake. x.mu is held.
func (x *Index) over(id string) []*waiter {
	var released []*waiter
	for w := range x.waiters {
		delete(w.left, id)
		if len(w.left) == 0 {
			delete(x.waiters, w)
			released = append(released, w)
		}
	}
	return released
}

func wakeAll(ws []*waiter) {
	for _, w := range ws {
		close(w.done)
	}
}

// Remove forgets the files and stops their indexing.
func (x *Index) Remove(ids []string) {
	x.mu.Lock()
	defer x.mu.Unlock()
	x.queue = slices.DeleteFunc(x.queue, func(d Doc) bool { return slices.Contains(ids, d.ID) })
	for _, id := range ids {
		delete(x.files, id)
		delete(x.held, id)
		delete(x.failed, id)
		wakeAll(x.over(id))
	}
	if x.current != nil && slices.Contains(ids, x.current.doc.ID) {
		x.current.removed = true
		x.current.cancel()
	}
}

// Copy gives each new id the stored vectors of its old id. Memory is filled when the new id is next needed.
func (x *Index) Copy(ctx context.Context, ids map[string]string) error {
	return x.c.Store.CopyRagVectors(ctx, ids)
}

// Rank is rag.Rank with the vectors that are ready joined in. Without any, or when the query can't be embedded, it
// is rag.Rank.
func (x *Index) Rank(ctx context.Context, docs []Doc, query string) []Passage {
	return x.rank(ctx, docs, query, attachedRule)
}

// RankRelated is rag.RankRelated with the vectors that are ready joined in, as Rank is rag.Rank.
func (x *Index) RankRelated(ctx context.Context, docs []Doc, query string) []Passage {
	return x.rank(ctx, docs, query, relatedRule)
}

func (x *Index) rank(ctx context.Context, docs []Doc, query string, r rule) []Passage {
	model := x.c.Model()
	ready := x.ready(docs, model)
	terms := passages.Terms(query)
	if len(terms) == 0 || ready == nil {
		return rankByWords(docs, query, r)
	}
	asked, err := x.embedQuery(ctx, model, query)
	if err != nil {
		if ctx.Err() == nil {
			x.c.Logger.Warn("query not embedded, files are searched by keywords only", "err", err)
		}
		return rankByWords(docs, query, r)
	}

	all, hits, keywords := byKeywords(docs, terms)
	cosines := make([]float64, len(all))
	var withWords, withVector []int
	closest := float32(0)
	for i, p := range all {
		if keywords[i] > 0 {
			withWords = append(withWords, i)
		}
		vector := ready[p.Doc][p.Ord]
		if len(vector) == 0 || len(vector) != len(asked) {
			all[i].Match = r.words(hits[i])
			continue
		}
		withVector = append(withVector, i)
		cosine := dot(asked, vector)
		cosines[i] = float64(cosine)
		all[i].Match = r.vector(hits[i], cosine)
		closest = max(closest, cosine)
	}
	matched := slices.ContainsFunc(all, func(p Passage) bool { return p.Match })
	joined := make([]float64, len(all))
	addPlaces(joined, withWords, keywords)
	addPlaces(joined, withVector, cosines)
	ranked := bestFirst(all, joined)
	if r.closest && !matched && closest >= minFallbackCosine {
		for i := range min(fallbackPassages, len(withVector)) {
			ranked[i].Match = true
		}
	}
	return ranked
}

// ready is, for each of docs, model's vectors in memory by Ord; nil when there is none at all. It ends the docs' hold
// on memory.
func (x *Index) ready(docs []Doc, model string) []map[int][]float32 {
	x.mu.Lock()
	defer x.mu.Unlock()
	out, found := make([]map[int][]float32, len(docs)), false
	for i, d := range docs {
		delete(x.held, d.ID)
		f := x.files[d.ID]
		if f == nil || f.model != model {
			continue
		}
		x.use(f)
		out[i] = map[int][]float32{}
		for ord, v := range f.byOrd {
			if len(v) > 0 {
				out[i][ord], found = v, true
			}
		}
	}
	if !found {
		return nil
	}
	return out
}

// embedQuery is the vector of query, of length 1.
func (x *Index) embedQuery(ctx context.Context, model, query string) ([]float32, error) {
	ctx, cancel := context.WithTimeout(ctx, queryTimeout)
	defer cancel()
	text := query
	if strings.Contains(strings.ToLower(model), "qwen3-embedding") {
		text = "Instruct: Given a question, retrieve the passages of a document that answer it\nQuery: " + query
	}
	out, err := x.c.Embed.Embed(ctx, model, []string{text})
	if err != nil {
		return nil, err
	}
	if x.c.Model() != model {
		return nil, errModelChanged
	}
	if len(out) != 1 {
		return nil, fmt.Errorf("%d vectors for the query", len(out))
	}
	return unit(out[0]), nil
}

// addPlaces ranks the passages in by scores, highest first, and adds each one's reciprocal rank to joined.
func addPlaces(joined []float64, in []int, scores []float64) {
	slices.SortStableFunc(in, func(a, b int) int { return cmp.Compare(scores[b], scores[a]) })
	for i, at := range in {
		joined[at] += 1 / float64(rrfK+i+1)
	}
}

// dot is the cosine of two vectors of length 1, in the precision they are kept in.
func dot(a, b []float32) float32 {
	var sum float64
	for i := range a {
		sum += float64(a[i]) * float64(b[i])
	}
	return float32(sum)
}

// Close stops the indexing and waits for the worker. What is stored stays, and a later Index goes on from it.
func (x *Index) Close() {
	x.mu.Lock()
	x.closed = true
	x.queue = nil
	for w := range x.waiters {
		close(w.done)
	}
	clear(x.waiters)
	x.mu.Unlock()
	x.cancel()
	<-x.done
}

func (x *Index) work() {
	defer close(x.done)
	for {
		j := x.next()
		if j == nil {
			select {
			case <-x.wake:
				continue
			case <-x.ctx.Done():
				return
			}
		}
		x.end(j, x.index(j))
		wakeAll(j.released)
		j.cancel()
	}
}

// next takes the first queued file; nil when there is none.
func (x *Index) next() *job {
	x.mu.Lock()
	defer x.mu.Unlock()
	if len(x.queue) == 0 {
		return nil
	}
	j := &job{doc: x.queue[0]}
	x.queue = slices.Delete(x.queue, 0, 1)
	j.ctx, j.cancel = context.WithCancel(x.ctx)
	x.current = j
	return j
}

// index embeds the passages of j's file that have no stored vector, a batch at a time.
func (x *Index) index(j *job) error {
	started := time.Now()
	if j.model = x.c.Model(); j.model == "" {
		return nil
	}
	ps := split(0, j.doc)
	x.mu.Lock()
	j.total = len(ps)
	x.mu.Unlock()
	stored, err := x.stored(j.ctx, j.doc.ID, j.model, len(ps))
	if err != nil {
		return err
	}
	held := make([]bool, len(ps))
	for _, r := range stored {
		held[r.Ord] = true
	}
	var missing []int
	for ord, ok := range held {
		if !ok {
			missing = append(missing, ord)
		}
	}
	if !x.keep(j, stored) || len(missing) == 0 {
		return nil
	}
	x.publish(j, false)

	for ords := range slices.Chunk(missing, batchSize) {
		texts := make([]string, len(ords))
		for i, ord := range ords {
			texts[i] = ps[ord].scored()
		}
		embedded, err := x.embed(j.ctx, j.model, texts)
		if err != nil {
			return err
		}
		rows := make([]store.RagVector, len(ords))
		for i, ord := range ords {
			rows[i] = store.RagVector{Ord: ord, Vector: unit(embedded[i])}
		}
		if err := x.c.Store.PutRagVectors(j.ctx, j.doc.ID, j.model, splitVersion, rows); err != nil {
			return err
		}
		if !x.keep(j, rows) {
			return nil
		}
		x.publish(j, false)
	}
	x.c.Logger.Info("file indexed", "id", j.doc.ID, "passages", j.total, "ms", time.Since(started).Milliseconds())
	return nil
}

// stored is the store's vectors of a file cut into total passages.
func (x *Index) stored(ctx context.Context, id, model string, total int) ([]store.RagVector, error) {
	rows, err := x.c.Store.RagVectors(ctx, id, model, splitVersion)
	return slices.DeleteFunc(rows, func(r store.RagVector) bool { return r.Ord < 0 || r.Ord >= total }), err
}

// embed is one vector per text. Texts the server refuses are sent again one by one, and one refused alone gets an
// empty vector.
func (x *Index) embed(ctx context.Context, model string, texts []string) ([][]float32, error) {
	if x.c.Model() != model {
		return nil, errModelChanged
	}
	out, err := x.c.Embed.Embed(ctx, model, texts)
	if x.c.Model() != model {
		return nil, errModelChanged
	}
	if errors.Is(err, provider.ErrEmbedRefused) {
		if len(texts) == 1 {
			return [][]float32{nil}, nil
		}
		out = make([][]float32, 0, len(texts))
		for i := range texts {
			one, err := x.embed(ctx, model, texts[i:i+1])
			if err != nil {
				return nil, err
			}
			out = append(out, one...)
		}
		return out, nil
	}
	if err != nil {
		return nil, err
	}
	if len(out) != len(texts) {
		return nil, fmt.Errorf("%d vectors for %d texts", len(out), len(texts))
	}
	return out, nil
}

// keep puts rows of j's file in memory and counts them; false when the file was removed or the index closed.
func (x *Index) keep(j *job, rows []store.RagVector) bool {
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.closed || j.removed {
		return false
	}
	f := x.files[j.doc.ID]
	if f == nil || j.done == 0 { // j.done == 0: what is there is from an earlier try, or another model
		f = newVectors(j.model, j.total)
		x.files[j.doc.ID] = f
	}
	f.put(rows)
	j.done += len(rows)
	x.use(f)
	x.evict()
	if f.missing == 0 {
		x.current = nil // before the last event, so whoever reacts to it finds the file finished
		j.released = x.over(j.doc.ID)
	}
	return true
}

func newVectors(model string, total int) *vectors {
	return &vectors{model: model, byOrd: make([][]float32, total), missing: total}
}

// put adds rows that f does not have yet.
func (f *vectors) put(rows []store.RagVector) {
	for _, r := range rows {
		f.byOrd[r.Ord] = r.Vector
		f.bytes += int64(4 * len(r.Vector))
	}
	f.missing -= len(rows)
}

// use marks f as the file used last. x.mu is held.
func (x *Index) use(f *vectors) {
	x.uses++
	f.used = x.uses
}

// evict drops whole files, the least recently used first, until the rest fits; the one being indexed and those held for
// a Rank stay. x.mu is held.
func (x *Index) evict() {
	maps.DeleteFunc(x.held, func(_ string, ctx context.Context) bool { return ctx.Err() != nil })
	var total int64
	for _, f := range x.files {
		total += f.bytes
	}
	for total > x.c.MaxBytes {
		oldest := ""
		for id, f := range x.files {
			if x.held[id] == nil && !x.indexing(id) && (oldest == "" || f.used < x.files[oldest].used) {
				oldest = id
			}
		}
		if oldest == "" {
			return
		}
		total -= x.files[oldest].bytes
		delete(x.files, oldest)
	}
}

// end finishes j. An error is logged and published, unless the file is gone or the index is closing.
func (x *Index) end(j *job, err error) {
	x.mu.Lock()
	if x.indexing(j.doc.ID) { // not finished in keep, nor removed
		j.released = x.over(j.doc.ID)
	}
	x.current = nil // before the event, so an Ensure that reacts to it queues the file again
	quiet := x.closed || j.removed
	if errors.Is(err, store.ErrNotFound) && !j.removed {
		delete(x.files, j.doc.ID)
		quiet = true
	}
	if err != nil && !quiet {
		x.failed[j.doc.ID] = true
	}
	x.mu.Unlock()
	if err == nil || quiet {
		return
	}
	x.c.Logger.Error("index file", "id", j.doc.ID, "err", err)
	x.publish(j, true)
}

func (x *Index) publish(j *job, failed bool) {
	x.c.Publish(event.AttachmentIndexing{ID: j.doc.ID, Done: j.done, Total: j.total, Failed: failed})
}

// unit is v scaled to length 1; empty when v has no direction (all zeros, or a value that is not a finite number).
func unit(v []float32) []float32 {
	var sum float64
	for _, f := range v {
		sum += float64(f) * float64(f)
	}
	if sum == 0 || math.IsNaN(sum) || math.IsInf(sum, 0) {
		return []float32{}
	}
	length := math.Sqrt(sum)
	out := make([]float32, len(v))
	for i, f := range v {
		out[i] = float32(float64(f) / length)
	}
	return out
}
