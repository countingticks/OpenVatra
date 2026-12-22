package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/rag"
)

const (
	// serverTimeout is long: a model may have to load, and then reads a whole file on the CPU.
	serverTimeout = 30 * time.Minute
	// embedBatch is how many texts one request carries, as in core's index.
	embedBatch = 16
)

// recorder fills a set with answers and vectors.
type recorder struct {
	set        *set
	llm, embed *server
	log        io.Writer
}

// record asks the questions without an answer, then embeds what has no vector. An answer that is there never changes.
func (r *recorder) record(ctx context.Context) error {
	for _, q := range r.set.questions {
		if _, ok := r.set.answers[q.ID]; ok {
			continue
		}
		text, err := r.llm.ask(ctx, prompt(r.set.docsOf(q), q.Question))
		if err != nil {
			return fmt.Errorf("%s: %w", q.ID, err)
		}
		a := answer{Answer: text, Sentences: []mark{}}
		for _, s := range rag.LinkSentences(text) {
			a.Sentences = append(a.Sentences, mark{Text: s.Text})
		}
		if err := r.set.saveAnswer(q.ID, a); err != nil {
			return err
		}
		fmt.Fprintf(r.log, "%s: %d sentences\n", q.ID, len(a.Sentences))
	}
	return r.embedMissing(ctx)
}

// prompt is what a chat sends for a question about files that fit whole.
func prompt(docs []rag.Doc, question string) string {
	var parts []string
	for _, d := range docs {
		parts = append(parts, budget.FileBlock(d.Name, d.Text))
	}
	return strings.Join(append(parts, question), "\n\n")
}

func (r *recorder) embedMissing(ctx context.Context) error {
	have := r.set.vectors[r.embed.model]
	if have == nil {
		have = map[string]string{}
		r.set.vectors[r.embed.model] = have
	}
	var texts []string
	seen := map[string]bool{}
	want := func(text string) {
		if key := hash(text); have[key] == "" && !seen[key] {
			seen[key] = true
			texts = append(texts, text)
		}
	}
	for _, q := range r.set.questions {
		for _, name := range q.Files {
			for _, p := range r.set.passages[name] {
				want(embedded(p))
			}
		}
		for _, m := range r.set.answers[q.ID].Sentences {
			want(m.Text)
		}
	}
	if len(texts) == 0 {
		return nil
	}

	var failed error
	for i := 0; i < len(texts) && failed == nil; i += embedBatch {
		batch := texts[i:min(i+embedBatch, len(texts))]
		var vs [][]float32
		if vs, failed = r.embed.vectors(ctx, batch); failed == nil {
			for j, v := range vs {
				have[hash(batch[j])] = encode(v)
			}
		}
	}
	if len(have) > 0 {
		failed = errors.Join(failed, r.set.saveVectors()) // what came before an error is kept
	}
	fmt.Fprintf(r.log, "%s: %d vectors\n", r.embed.model, len(have))
	return failed
}

// server is a local OpenAI-compatible server.
type server struct {
	base, model string // base without /v1
	http        *http.Client
}

func newServer(base, model string) *server {
	base = strings.TrimSuffix(strings.TrimSuffix(base, "/"), "/v1")
	return &server{base: base, model: model, http: &http.Client{
		Timeout:   serverTimeout,
		Transport: &http.Transport{}, // no proxy: the files' text stays on this PC
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}}
}

// ask is the model's answer to one message, the same one for the same message.
func (s *server) ask(ctx context.Context, content string) (string, error) {
	var out struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	err := s.post(ctx, "/v1/chat/completions", map[string]any{
		"model":                s.model,
		"messages":             []map[string]string{{"role": "user", "content": content}},
		"temperature":          0,
		"seed":                 1,
		"stream":               false,
		"chat_template_kwargs": map[string]any{"enable_thinking": false},
	}, &out)
	if err != nil {
		return "", err
	}
	if len(out.Choices) == 0 || strings.TrimSpace(out.Choices[0].Message.Content) == "" {
		return "", errors.New("the chat model gave no answer")
	}
	return out.Choices[0].Message.Content, nil
}

// vectors embeds texts and scales the vectors to length 1.
func (s *server) vectors(ctx context.Context, texts []string) ([][]float32, error) {
	var out struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := s.post(ctx, "/v1/embeddings", map[string]any{"model": s.model, "input": texts}, &out); err != nil {
		return nil, err
	}
	vs := make([][]float32, len(texts))
	for _, d := range out.Data {
		if d.Index < 0 || d.Index >= len(vs) {
			return nil, fmt.Errorf("the embedding server sent a vector for text %d of %d", d.Index, len(texts))
		}
		vs[d.Index] = unit(d.Embedding)
	}
	for i, v := range vs {
		if v == nil {
			return nil, fmt.Errorf("the embedding server sent no vector for text %d of %d", i, len(texts))
		}
	}
	return vs, nil
}

func (s *server) post(ctx context.Context, path string, in, out any) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.base+path, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("%s: status %d: %s", req.URL, resp.StatusCode, b)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

// unit is v at length 1, nil when it has none.
func unit(v []float32) []float32 {
	var sum float64
	for _, x := range v {
		sum += float64(x) * float64(x)
	}
	if sum == 0 {
		return nil
	}
	n := math.Sqrt(sum)
	out := make([]float32, len(v))
	for i, x := range v {
		out[i] = float32(float64(x) / n)
	}
	return out
}
