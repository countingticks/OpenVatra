package rag

import (
	"context"
	"slices"
	"time"

	"github.com/countingticks/openvatra/core/internal/sentences"
)

// defaultLinkWait is IndexConfig.LinkWait when it is 0.
const defaultLinkWait = 60 * time.Second

// Link is the links of answer, which answers question, to docs: by meaning where there are vectors and by keywords
// elsewhere. The error is ctx's.
func (x *Index) Link(ctx context.Context, docs []Doc, question, answer string) ([]Link, error) {
	ss := LinkSentences(answer)
	if len(ss) == 0 || len(docs) == 0 {
		return nil, ctx.Err()
	}
	v := x.linkVectors(ctx, docs, ss)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	best := make([]*Passage, len(ss))
	for i, cs := range Candidates(ss, docs, v) {
		if p, ok := Best(cs, LinkLimits); ok {
			best[i] = &p
		}
	}
	links := Links(question, answer, ss, docs, best)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return links, nil
}

// linkVectors indexes what is missing of docs, for at most LinkWait, and embeds the sentences. It has none when there
// is nothing to compare by meaning.
func (x *Index) linkVectors(ctx context.Context, docs []Doc, ss []sentences.Sentence) LinkVectors {
	model := x.c.Model()
	if model == "" {
		return LinkVectors{}
	}
	if x.Pending(ctx, docs) {
		waitCtx, cancel := context.WithTimeout(ctx, x.c.LinkWait)
		x.Wait(waitCtx, docs)
		cancel()
	}
	ready := x.ready(docs, model) // also after an error: it ends the files' hold on memory
	if ready == nil || ctx.Err() != nil {
		return LinkVectors{}
	}
	embedded, err := x.embedSentences(ctx, model, ss)
	if err != nil {
		if ctx.Err() == nil && x.ctx.Err() == nil {
			x.c.Logger.Warn("answer not embedded, its links are found by keywords only", "err", err)
		}
		return LinkVectors{}
	}
	return LinkVectors{Sentences: embedded, Passages: ready}
}

// embedSentences is one vector of length 1 per sentence, empty for one the server refuses. Close ends it.
func (x *Index) embedSentences(ctx context.Context, model string, ss []sentences.Sentence) ([][]float32, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(x.ctx, cancel)()

	out := make([][]float32, 0, len(ss))
	for batch := range slices.Chunk(ss, batchSize) {
		texts := make([]string, len(batch))
		for i, s := range batch {
			texts[i] = s.Text
		}
		batchCtx, end := context.WithTimeout(ctx, x.c.LinkWait)
		embedded, err := x.embed(batchCtx, model, texts)
		end()
		if err != nil {
			return nil, err
		}
		for _, v := range embedded {
			out = append(out, unit(v))
		}
	}
	return out, nil
}
