package llamacpp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/engine"
	"github.com/countingticks/openvatra/core/internal/provider"
)

// serveCount answers a count: a token is a word, and every prompt has 42. False: r asks for something else.
func serveCount(w http.ResponseWriter, r *http.Request) bool {
	switch r.URL.Path {
	case "/tokenize":
		var in struct {
			Content string `json:"content"`
		}
		json.NewDecoder(r.Body).Decode(&in)
		fmt.Fprintf(w, `{"tokens":%s}`, mustJSON(make([]int, len(strings.Fields(in.Content)))))
	case "/v1/chat/completions/input_tokens":
		fmt.Fprint(w, `{"input_tokens":42}`)
	default:
		return false
	}
	return true
}

// countFixture is a provider with a settings key and a manual clock, over a server that counts and answers "ok".
type countFixture struct {
	*Provider
	up    *upstream
	ev    *eventLog
	keep  *instances
	clock *fakeClock
	rec   *recorder
	key   atomic.Value
	// start runs in every load; its error is the load's. nil = nothing.
	start func() error
	// count answers the counts instead of serveCount; nil = serveCount does.
	count http.HandlerFunc
}

func newCountFixture(t *testing.T) *countFixture {
	t.Helper()
	f := &countFixture{ev: &eventLog{}, keep: &instances{}, clock: &fakeClock{}, rec: &recorder{}}
	f.key.Store("one")
	f.up = &upstream{handler: func(n int, w http.ResponseWriter, r *http.Request) {
		r.Body = io.NopCloser(strings.NewReader(f.up.bodies()[n]))
		if r.URL.Path == "/v1/chat/completions" {
			sse(w, `{"choices":[{"delta":{"content":"ok"}}]}`, `[DONE]`)
			return
		}
		if f.count != nil {
			f.count(w, r)
			return
		}
		serveCount(w, r)
	}}
	url := f.up.start(t)
	f.Provider = New(Config{
		Plan: testPlan,
		Start: func(_ context.Context, spec engine.Spec) (engine.Instance, error) {
			f.ev.add("start " + spec.Model)
			if f.start != nil {
				if err := f.start(); err != nil {
					return nil, err
				}
			}
			inst := &fakeInstance{id: spec.Model, url: url, events: f.ev, exited: make(chan struct{}),
				measured: engine.Resources{Known: true}}
			f.keep.put(inst)
			return inst, nil
		},
		EmbeddingModel: func() string { return "embed" },
		LoadTimeout:    10 * time.Second,
		IdleTimeout:    func(string) time.Duration { return 15 * time.Minute },
		AfterFunc:      f.clock.AfterFunc,
		Key:            func(string, bool) string { return f.key.Load().(string) },
		Record:         f.rec.record,
	})
	return f
}

func (f *countFixture) load(t *testing.T, model string) {
	t.Helper()
	if err := f.Load(context.Background(), model); err != nil {
		t.Fatal(err)
	}
}

// ask is a request to model with one message.
func ask(model string) provider.Request {
	return provider.Request{Model: model, Messages: []provider.Message{provider.TextMessage("user", "hi")}}
}

func TestCountNeedsTheServerTheNextPromptWouldMeet(t *testing.T) {
	for _, c := range []struct {
		name  string
		model string
		setup func(t *testing.T, f *countFixture)
	}{
		{"nothing is loaded", "a", func(*testing.T, *countFixture) {}},
		{"another model is loaded", "a", func(t *testing.T, f *countFixture) { f.load(t, "b") }},
		{"the model is still loading", "a", func(t *testing.T, f *countFixture) {
			gate, loaded := make(chan struct{}), make(chan error, 1)
			f.start = func() error { <-gate; return nil }
			go func() { loaded <- f.Load(context.Background(), "a") }()
			waitFor(t, f.ev, "start a")
			t.Cleanup(func() {
				close(gate)
				if err := <-loaded; err != nil {
					t.Error(err)
				}
			})
		}},
		{"the load failed", "a", func(t *testing.T, f *countFixture) {
			f.start = func() error { return errors.New("no memory") }
			if err := f.Load(context.Background(), "a"); err == nil {
				t.Fatal("the load went well")
			}
		}},
		{"its settings changed", "a", func(t *testing.T, f *countFixture) {
			f.load(t, "a")
			f.key.Store("two")
		}},
		{"its server exited", "a", func(t *testing.T, f *countFixture) {
			f.load(t, "a")
			f.keep.get("a").stopped.Store(true)
		}},
		{"it is the embedding model", "embed", func(t *testing.T, f *countFixture) { f.load(t, "embed") }},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newCountFixture(t)
			c.setup(t, f)
			before := f.ev.get()
			if f.Ready(c.model) {
				t.Error("Ready = true")
			}
			if n, err := f.CountTexts(context.Background(), c.model, []string{"one"}); !errors.Is(err, provider.ErrNotLoaded) {
				t.Errorf("CountTexts = %v, %v; want ErrNotLoaded", n, err)
			}
			if n, err := f.CountRequest(context.Background(), ask(c.model)); !errors.Is(err, provider.ErrNotLoaded) {
				t.Errorf("CountRequest = %d, %v; want ErrNotLoaded", n, err)
			}
			if got := f.up.bodies(); len(got) != 0 {
				t.Errorf("the server saw %q", got)
			}
			if got := f.ev.get(); !equal(got, before) {
				t.Errorf("events = %v, want %v: a count loads nothing", got, before)
			}
		})
	}
}

func TestCountTexts(t *testing.T) {
	t.Run("in order, an empty one without a request", func(t *testing.T) {
		f := newCountFixture(t)
		f.load(t, "a")
		if !f.Ready("a") {
			t.Fatal("the loaded model is not ready")
		}
		got, err := f.CountTexts(context.Background(), "a", []string{"one two three", "", "four"})
		if err != nil || !slices.Equal(got, []int{3, 0, 1}) {
			t.Fatalf("CountTexts = %v, %v; want 3, 0, 1", got, err)
		}
		if want := []string{`{"content":"one two three"}`, `{"content":"four"}`}; !slices.Equal(f.up.bodies(), want) {
			t.Fatalf("bodies = %q, want %q", f.up.bodies(), want)
		}
	})

	t.Run("a 500 is an error without the body's text", func(t *testing.T) {
		f := newCountFixture(t)
		f.load(t, "a")
		f.cfg.Tokenize = func(context.Context, string, []string) ([]int, error) {
			t.Error("Tokenize was asked after the server failed")
			return nil, nil
		}
		f.count = func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			if strings.Contains(string(body), "secret") {
				w.WriteHeader(http.StatusInternalServerError)
				w.Write(body)
				return
			}
			r.Body = io.NopCloser(strings.NewReader(string(body)))
			serveCount(w, r)
		}
		got, err := f.CountTexts(context.Background(), "a", []string{"fine", "secret"})
		if got != nil || err == nil || err.Error() != "count answered 500" {
			t.Errorf("CountTexts = %v, %v; want only the status", got, err)
		}
		req := provider.Request{Model: "a", Messages: []provider.Message{provider.TextMessage("user", "secret")}}
		if n, err := f.CountRequest(context.Background(), req); n != 0 || err == nil || err.Error() != "count answered 500" {
			t.Errorf("CountRequest = %d, %v; want only the status", n, err)
		}
	})
}

func TestCountTextsOfAModelThatIsNotLoaded(t *testing.T) {
	f := newCountFixture(t)
	var asked []string
	f.cfg.Tokenize = func(ctx context.Context, model string, texts []string) ([]int, error) {
		if end, ok := ctx.Deadline(); !ok || time.Until(end) > tokenizeTimeout {
			t.Errorf("a deadline %v, want one within %v", end, tokenizeTimeout)
		}
		asked = append(asked, model+": "+strings.Join(texts, "|"))
		return []int{7, provider.Uncounted}, nil
	}
	got, err := f.CountTexts(context.Background(), "a", []string{"one", "two"})
	if err != nil || !slices.Equal(got, []int{7, provider.Uncounted}) {
		t.Fatalf("CountTexts = %v, %v; want Tokenize's answer", got, err)
	}
	if n, err := f.CountRequest(context.Background(), ask("a")); !errors.Is(err, provider.ErrNotLoaded) {
		t.Errorf("CountRequest = %d, %v; want ErrNotLoaded", n, err)
	}
	if ev := f.ev.get(); len(ev) != 0 {
		t.Errorf("events = %v, want none: a count loads nothing", ev)
	}

	f.load(t, "a")
	if got, err := f.CountTexts(context.Background(), "a", []string{"one two three"}); err != nil || !slices.Equal(got, []int{3}) {
		t.Fatalf("CountTexts = %v, %v; want the server's 3", got, err)
	}
	if !slices.Equal(asked, []string{"a: one|two"}) {
		t.Errorf("Tokenize was asked for %q, want only while the model wasn't loaded", asked)
	}
}

func TestACountDuringAnAnswer(t *testing.T) {
	f := newSlotFixture(t, nil)
	f.chat("A", 2000, 0)
	release := make(chan struct{})
	f.set(func(s *slotServer) { s.hold["chat"], s.prompt, s.cached = release, 3000, 2010 })
	answered := make(chan error, 1)
	go func() {
		_, err := f.p.Complete(context.Background(), request("A"), func(provider.Delta) {})
		answered <- err
	}()
	f.waitEvent("chat A", 2) // after "start m" and the first answer

	cache := f.p.slots[provider.KindChat].cur.cache
	owner, tokens := cache.owner, cache.tokens
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if n, err := f.p.CountTexts(ctx, "m", []string{"one two"}); err != nil || !slices.Equal(n, []int{2}) {
		t.Fatalf("CountTexts = %v, %v; want 2", n, err)
	}
	if n, err := f.p.CountRequest(ctx, request("B")); err != nil || n != 42 {
		t.Fatalf("CountRequest = %d, %v; want 42", n, err)
	}
	select {
	case err := <-answered:
		t.Fatalf("the answer ended before the counts returned: %v", err)
	default:
	}
	if owner != "A" || tokens != 2010 || cache.owner != owner || cache.tokens != tokens {
		t.Errorf("the cache went from %q, %d to %q, %d", owner, tokens, cache.owner, cache.tokens)
	}

	close(release)
	if err := <-answered; err != nil {
		t.Fatal(err)
	}
	if cache.owner != "A" || cache.tokens != 3010 {
		t.Errorf("after the answer the cache is %q, %d; want A, 3010", cache.owner, cache.tokens)
	}
}

func TestCountsSendNoSignalAndPutOffNoUnload(t *testing.T) {
	f := newCountFixture(t)
	if _, err := f.Complete(context.Background(), ask("a"), func(provider.Delta) {}); err != nil {
		t.Fatal(err)
	}
	f.rec.waitRecorded(t, 1) // the load records after its last signal
	signals, stop := f.Subscribe()
	defer stop()
	for range 2 {
		f.clock.Advance(7 * time.Minute)
		for range 3 {
			if _, err := f.CountTexts(context.Background(), "a", []string{"one"}); err != nil {
				t.Fatal(err)
			}
			if _, err := f.CountRequest(context.Background(), ask("a")); err != nil {
				t.Fatal(err)
			}
		}
	}
	select {
	case <-signals:
		t.Error("a count sent a signal")
	default:
	}
	if got := f.ev.get(); !equal(got, []string{"start a"}) {
		t.Fatalf("events after 14 minutes = %v", got)
	}
	f.clock.Advance(time.Minute) // 15 since the answer
	waitFor(t, f.ev, "start a", "stop a")
}

func TestAnUnloadDoesNotWaitForACount(t *testing.T) {
	f := newCountFixture(t)
	f.load(t, "a")
	entered := make(chan struct{})
	exited := f.keep.get("a").exited
	f.count = func(http.ResponseWriter, *http.Request) {
		close(entered)
		<-exited
		panic(http.ErrAbortHandler) // a server that is gone drops the connection
	}
	counted := make(chan error, 1)
	go func() {
		_, err := f.CountTexts(context.Background(), "a", []string{"one"})
		counted <- err
	}()
	<-entered
	if !f.Unload("a") {
		t.Fatal("nothing was loaded")
	}
	waitFor(t, f.ev, "start a", "stop a") // the count goes on until this stop
	if err := <-counted; err == nil || errors.Is(err, provider.ErrNotLoaded) || errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("CountTexts = %v, want the request's error", err)
	}
}

func TestCountRequestSendsWhatShapesThePrompt(t *testing.T) {
	const hi = `{"role":"user","content":"hi"}`
	temp := 0.5
	image := provider.Message{Role: "user", Parts: []provider.Part{
		{Kind: provider.PartText, Text: "look"}, {Kind: provider.PartImage, Ref: "x", Text: "x.png"}}}
	for _, c := range []struct {
		name   string
		change func(r *provider.Request)
		want   string
	}{
		{"it ends with a message", func(*provider.Request) {}, `{"messages":[` + hi + `],"model":"a"}`},
		{"nothing of sampling, streaming or caching", func(r *provider.Request) {
			r.CacheKey, r.MaxOut, r.Schema = "c1", 100, json.RawMessage(`{"type":"array"}`)
			r.Sampling = provider.Sampling{Temperature: &temp, DRY: true}
		}, `{"messages":[` + hi + `],"model":"a"}`},
		{"it ends with an answer", func(r *provider.Request) {
			r.Messages = append(r.Messages, provider.TextMessage("assistant", "hello"))
		}, `{"add_generation_prompt":false,"messages":[` + hi + `,{"role":"assistant","content":"hello"}],"model":"a"}`},
		{"thinking off", func(r *provider.Request) { r.NoThinking = true },
			`{"chat_template_kwargs":{"enable_thinking":false},"messages":[` + hi + `],"model":"a"}`},
		{"an effort", func(r *provider.Request) { r.Effort = "high" },
			`{"chat_template_kwargs":{"reasoning_effort":"high"},"messages":[` + hi + `],"model":"a"}`},
		{"a tool", func(r *provider.Request) {
			r.Tools = []provider.ToolSchema{{Name: "find", Description: "Finds", Parameters: json.RawMessage(`{}`)}}
		}, `{"messages":[` + hi + `],"model":"a","tools":[{"function":{"description":"Finds","name":"find","parameters":{}},"type":"function"}]}`},
		{"an image", func(r *provider.Request) { r.Messages = []provider.Message{image} },
			`{"messages":[{"role":"user","content":[{"type":"text","text":"look"},` +
				`{"type":"image_url","image_url":{"url":"data:image/png;base64,cG5n"}}]}],"model":"a"}`},
		{"a gone image", func(r *provider.Request) {
			gone := image
			gone.Parts = []provider.Part{image.Parts[0], {Kind: provider.PartImage, Ref: "gone", Text: "x.png"}}
			r.Messages = []provider.Message{gone}
		}, `{"messages":[{"role":"user","content":[{"type":"text","text":"look"},` +
			`{"type":"text","text":"[image: x.png] (this file is no longer available)"}]}],"model":"a"}`},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newCountFixture(t)
			f.cfg.Image = func(_ context.Context, ref string) (string, []byte, error) {
				if ref == "gone" {
					return "", nil, provider.ErrImageGone
				}
				return "image/png", []byte("png"), nil
			}
			req := ask("a")
			c.change(&req)
			if _, err := f.Complete(context.Background(), req, func(provider.Delta) {}); err != nil {
				t.Fatal(err)
			}
			if n, err := f.CountRequest(context.Background(), req); err != nil || n != 42 {
				t.Fatalf("CountRequest = %d, %v; want 42", n, err)
			}
			bodies := f.up.bodies()
			if len(bodies) != 2 || bodies[1] != c.want {
				t.Fatalf("bodies = %q, want the count's to be %s", bodies, c.want)
			}
			sent, counted := requestKeys(t, bodies[0]), requestKeys(t, bodies[1])
			for _, key := range []string{"model", "messages", "tools", "chat_template_kwargs"} {
				if string(sent[key]) != string(counted[key]) {
					t.Errorf("%s: the answer's is %s, the count's %s", key, sent[key], counted[key])
				}
			}
		})
	}
}
