package rag

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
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
	Logger   *slog.Logger // nil = discard
	MaxBytes int64        // vectors kept in memory; 0 = 64 MiB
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
}

// job is one file being indexed. Only the worker touches it, except removed, which Index.mu guards.
type job struct {
	doc         Doc
	ctx         context.Context
	cancel      context.CancelFunc
	removed     bool
	model       string
	done, total int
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
	x := &Index{c: c, wake: make(chan struct{}, 1), done: make(chan struct{}), files: map[string]*vectors{}}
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
	if x.closed || x.current != nil && x.current.doc.ID == doc.ID && !x.current.removed {
		return
	}
	if f := x.files[doc.ID]; f != nil && f.model == model && f.missing == 0 {
		x.use(f)
		return
	}
	if slices.ContainsFunc(x.queue, func(d Doc) bool { return d.ID == doc.ID }) {
		return
	}
	x.queue = append(x.queue, doc)
	select {
	case x.wake <- struct{}{}:
	default:
	}
}

// Remove forgets the files and stops their indexing.
func (x *Index) Remove(ids []string) {
	x.mu.Lock()
	defer x.mu.Unlock()
	x.queue = slices.DeleteFunc(x.queue, func(d Doc) bool { return slices.Contains(ids, d.ID) })
	for _, id := range ids {
		delete(x.files, id)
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
	model := x.c.Model()
	ready := x.ready(docs, model)
	terms := passages.Terms(query)
	if len(terms) == 0 || ready == nil {
		return Rank(docs, query)
	}
	asked, err := x.embedQuery(ctx, model, query)
	if err != nil {
		if ctx.Err() == nil {
			x.c.Logger.Warn("query not embedded, files are searched by keywords only", "err", err)
		}
		return Rank(docs, query)
	}

	all, keywords := byKeywords(docs, terms)
	cosines := make([]float64, len(all))
	var withWords, withVector []int
	for i, p := range all {
		if keywords[i] > 0 {
			withWords = append(withWords, i)
		}
		vector := ready[p.Doc][p.Ord]
		if len(vector) == 0 || len(vector) != len(asked) {
			continue
		}
		withVector = append(withVector, i)
		cosine := dot(asked, vector)
		cosines[i] = float64(cosine)
		if cosine >= minCosine {
			all[i].Match = true
		}
	}
	joined := make([]float64, len(all))
	addPlaces(joined, withWords, keywords)
	addPlaces(joined, withVector, cosines)
	return bestFirst(all, joined)
}

// ready is, for each of docs, model's vectors in memory by Ord; nil when there is none at all.
func (x *Index) ready(docs []Doc, model string) []map[int][]float32 {
	x.mu.Lock()
	defer x.mu.Unlock()
	out, found := make([]map[int][]float32, len(docs)), false
	for i, d := range docs {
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
	j.total = len(ps)
	stored, err := x.c.Store.RagVectors(j.ctx, j.doc.ID, j.model, splitVersion)
	if err != nil {
		return err
	}
	held := make([]bool, len(ps))
	stored = slices.DeleteFunc(stored, func(r store.RagVector) bool { return r.Ord < 0 || r.Ord >= len(ps) })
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
		embedded, err := x.embed(j, texts)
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

// embed is one vector per text. Texts the server refuses are sent again one by one, and one refused alone gets an
// empty vector.
func (x *Index) embed(j *job, texts []string) ([][]float32, error) {
	if x.c.Model() != j.model {
		return nil, errModelChanged
	}
	out, err := x.c.Embed.Embed(j.ctx, j.model, texts)
	if x.c.Model() != j.model {
		return nil, errModelChanged
	}
	if errors.Is(err, provider.ErrEmbedRefused) {
		if len(texts) == 1 {
			return [][]float32{nil}, nil
		}
		out = make([][]float32, 0, len(texts))
		for i := range texts {
			one, err := x.embed(j, texts[i:i+1])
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
		return nil, fmt.Errorf("%d vectors for %d passages", len(out), len(texts))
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
		f = &vectors{model: j.model, byOrd: make([][]float32, j.total), missing: j.total}
		x.files[j.doc.ID] = f
	}
	for _, r := range rows {
		f.byOrd[r.Ord] = r.Vector
		f.bytes += int64(4 * len(r.Vector))
	}
	f.missing -= len(rows)
	j.done += len(rows)
	x.use(f)
	x.evict(f)
	if f.missing == 0 {
		x.current = nil // before the last event, so whoever reacts to it finds the file finished
	}
	return true
}

// use marks f as the file used last. x.mu is held.
func (x *Index) use(f *vectors) {
	x.uses++
	f.used = x.uses
}

// evict drops whole files, the least recently used first, until the rest fits; added stays. x.mu is held.
func (x *Index) evict(added *vectors) {
	var total int64
	for _, f := range x.files {
		total += f.bytes
	}
	for total > x.c.MaxBytes {
		oldest := ""
		for id, f := range x.files {
			if f != added && (oldest == "" || f.used < x.files[oldest].used) {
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
	x.current = nil // before the event, so an Ensure that reacts to it queues the file again
	quiet := x.closed || j.removed
	if errors.Is(err, store.ErrNotFound) && !j.removed {
		delete(x.files, j.doc.ID)
		quiet = true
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
