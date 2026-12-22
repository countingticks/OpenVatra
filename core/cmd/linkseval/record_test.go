package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/countingticks/openvatra/core/internal/budget"
)

// models is a chat and an embedding server that count what they are asked.
type models struct {
	url    string
	asked  atomic.Int32 // requests of both kinds
	chats  []string     // the request bodies
	inputs []int        // texts per embeddings request
}

func newModels(t *testing.T, answer string) *models {
	t.Helper()
	m := &models{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.asked.Add(1)
		var body struct {
			Messages []struct{ Content string }
			Input    []string
		}
		raw := json.RawMessage{}
		if err := json.NewDecoder(r.Body).Decode(&raw); err != nil || json.Unmarshal(raw, &body) != nil {
			http.Error(w, "bad body", http.StatusBadRequest)
			return
		}
		switch r.URL.Path {
		case "/v1/chat/completions":
			m.chats = append(m.chats, string(raw))
			_ = json.NewEncoder(w).Encode(map[string]any{
				"choices": []any{map[string]any{"message": map[string]string{"content": answer}}},
			})
		case "/v1/embeddings":
			m.inputs = append(m.inputs, len(body.Input))
			var data []any
			for i := range body.Input {
				data = append(data, map[string]any{"index": i, "embedding": []float32{3, 4}})
			}
			slices.Reverse(data) // the index says which text a vector is for
			_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	m.url = srv.URL
	return m
}

func recordArgs(dir, llm, embed string) []string {
	return []string{"--set", dir, "--record", "--llm", llm, "--model", "chatter", "--embed", embed, "--embed-model", testModel}
}

func TestRecord(t *testing.T) {
	f := measured()
	f.sentences = nil // no vectors yet
	delete(f.answers, "q-en")
	dir := f.write(t)
	kept, err := os.ReadFile(filepath.Join(dir, "answers", "q-ro.json"))
	if err != nil {
		t.Fatal(err)
	}
	m := newModels(t, "# Broken\n\n"+boiler+" Yes. "+cats)

	if code, _, errs := eval(t, recordArgs(dir, m.url, m.url)...); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}

	if len(m.chats) != 1 {
		t.Fatalf("%d chats, want 1", len(m.chats))
	}
	var chat struct {
		Model             string
		Messages          []struct{ Content string }
		Temperature, Seed *float64
	}
	if err := json.Unmarshal([]byte(m.chats[0]), &chat); err != nil {
		t.Fatal(err)
	}
	prompt := budget.FileBlock("a.txt", strings.Join(f.files["a.txt"], "\n")) + "\n\nWhat is broken?"
	if chat.Model != "chatter" || len(chat.Messages) != 1 || chat.Messages[0].Content != prompt ||
		chat.Temperature == nil || *chat.Temperature != 0 || chat.Seed == nil || *chat.Seed != 1 {
		t.Errorf("asked %s", m.chats[0])
	}

	s, err := loadSet(dir)
	if err != nil {
		t.Fatal(err)
	}
	got := s.answers["q-en"]
	if len(got.Sentences) != 2 || got.Sentences[0].Text != boiler || got.Sentences[1].Text != cats ||
		got.Sentences[0].Fits != nil || got.Sentences[1].Fits != nil {
		t.Errorf("recorded %+v", got)
	}
	if again, _ := os.ReadFile(filepath.Join(dir, "answers", "q-ro.json")); string(again) != string(kept) {
		t.Errorf("the existing answer is now %s", again)
	}
	// 4 passages and 4 sentences, each at length 1.
	if n := len(s.vectors[testModel]); n != 8 {
		t.Errorf("%d vectors, want 8", n)
	}
	v, err := decode(s.vectors[testModel][hash("# D\n# D\n"+roof)])
	if err != nil || !slices.Equal(v, []float32{0.6, 0.8}) {
		t.Errorf("vector %v, %v", v, err)
	}

	before := m.asked.Load()
	if code, _, errs := eval(t, recordArgs(dir, m.url, m.url)...); code != 0 || m.asked.Load() != before {
		t.Errorf("a second run ended with %d and asked %d times: %s", code, m.asked.Load()-before, errs)
	}
}

func TestRecordEmbedsSixteenAtATime(t *testing.T) {
	f := measured()
	f.sentences, f.answers = nil, nil
	f.questions = f.questions[:1]
	f.files["a.txt"] = nil
	for i := range 20 {
		f.files["a.txt"] = append(f.files["a.txt"], "# "+strings.Repeat("x", i+1)+"\ntext")
	}
	m := newModels(t, "No.")
	if code, _, errs := eval(t, recordArgs(f.write(t), m.url, m.url)...); code != 0 {
		t.Fatalf("exit %d: %s", code, errs)
	}
	if !slices.Equal(m.inputs, []int{16, 4}) {
		t.Fatalf("texts per request %v", m.inputs)
	}
}

func TestRecordRefusesOtherHosts(t *testing.T) {
	f := measured()
	delete(f.answers, "q-en")
	dir := f.write(t)
	m := newModels(t, boiler)
	for _, other := range []string{
		"http://example.com", "https://127.0.0.1:1", "http://127.0.0.1.example.com", "http://127.0.0.1@example.com", "127.0.0.1:8081",
	} {
		for _, args := range [][]string{recordArgs(dir, other, m.url), recordArgs(dir, m.url, other)} {
			if code, _, _ := eval(t, args...); code != 2 {
				t.Errorf("%s: exit %d, want 2", other, code)
			}
		}
	}
	if n := m.asked.Load(); n != 0 {
		t.Errorf("%d requests were sent", n)
	}
}
