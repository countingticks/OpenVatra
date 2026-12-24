package rag

import (
	"context"
	"slices"
	"time"

	"github.com/countingticks/openvatra/core/internal/sentences"
)

// defaultLinkWait is IndexConfig.LinkWait when it is 0.
const defaultLinkWait = 60 * time.Second

// Link is the links of answer to docs, by meaning where there are vectors and by keywords elsewhere. The error is ctx's.
func (x *Index) Link(ctx context.Context, docs []Doc, answer string) ([]Link, error) {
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
	links := Links(answer, ss, docs, best)
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return links, nil
}

// linkVectors indexes what is missing of the files in docs, for at most LinkWait, then embeds the sentences and the
// passages of the Unstored docs. It has none when there is nothing to compare by meaning.
func (x *Index) linkVectors(ctx context.Context, docs []Doc, ss []sentences.Sentence) LinkVectors {
	model := x.c.Model()
	if model == "" {
		return LinkVectors{}
	}
	var files []Doc
	var unstored []Passage
	for i, d := range docs {
		if d.Unstored {
			unstored = append(unstored, split(i, d)...)
		} else {
			files = append(files, d)
		}
	}
	if x.Pending(ctx, files) {
		waitCtx, cancel := context.WithTimeout(ctx, x.c.LinkWait)
		x.Wait(waitCtx, files)
		cancel()
	}
	ready := x.ready(docs, model) // also after an error: it ends the files' hold on memory
	if ready == nil && len(unstored) == 0 || ctx.Err() != nil {
		return LinkVectors{}
	}
	if ready == nil {
		ready = make([]map[int][]float32, len(docs))
	}
	embedded, err := x.embedSentences(ctx, model, ss)
	if err != nil {
		if ctx.Err() == nil && x.ctx.Err() == nil {
			x.c.Logger.Warn("answer not embedded, its links are found by keywords only", "err", err)
		}
		return LinkVectors{}
	}
	if err := x.embedPassages(ctx, model, unstored, ready); err != nil && ctx.Err() == nil && x.ctx.Err() == nil {
		x.c.Logger.Warn("not every passage embedded, the rest is matched by keywords only", "err", err)
	}
	return LinkVectors{Sentences: embedded, Passages: ready}
}

// embedPassages puts the vectors of ps in vectors, by Doc and Ord, until all are there or LinkWait is over; an error
// leaves those before it. Close ends it.
func (x *Index) embedPassages(ctx context.Context, model string, ps []Passage, vectors []map[int][]float32) error {
	ctx, cancel := context.WithTimeout(ctx, x.c.LinkWait)
	defer cancel()
	defer context.AfterFunc(x.ctx, cancel)()

	for batch := range slices.Chunk(ps, batchSize) {
		texts := make([]string, len(batch))
		for i, p := range batch {
			texts[i] = p.scored()
		}
		embedded, err := x.embed(ctx, model, texts)
		if ctx.Err() != nil {
			return nil
		}
		if err != nil {
			return err
		}
		for i, p := range batch {
			if vectors[p.Doc] == nil {
				vectors[p.Doc] = map[int][]float32{}
			}
			vectors[p.Doc][p.Ord] = unit(embedded[i])
		}
	}
	return nil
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
