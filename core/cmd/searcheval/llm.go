package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/countingticks/openvatra/core/internal/provider"
	runpkg "github.com/countingticks/openvatra/core/internal/run"
)

// llmTimeout is long because a model may have to load before it answers.
const llmTimeout = 120 * time.Second

// llmClient asks a local OpenAI-compatible server (OpenVatra's local API, llama-swap) for the queries a chat would write.
type llmClient struct {
	base, model string // base without /v1
	key         string // "" = the server asks for none
	http        *http.Client
}

func newLLM(base, model, key string) *llmClient {
	base = strings.TrimSuffix(strings.TrimSuffix(base, "/"), "/v1")
	return &llmClient{base: base, model: model, key: key, http: &http.Client{Timeout: llmTimeout}}
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// queries is the queries for text: the model's, or what a chat falls back to when its answer has none. A call that
// fails is an error, unlike in a chat: a recorded fallback would look like the model's own query.
func (c *llmClient) queries(ctx context.Context, history []turn, text string) ([]string, error) {
	turns := make([]runpkg.QueryTurn, len(history))
	for i, t := range history {
		turns[i] = runpkg.QueryTurn{Role: t.Role, Text: t.Text}
	}
	answer, err := c.complete(ctx, runpkg.QueriesRequest(c.model, time.Now(), turns, text, false))
	if err != nil {
		return nil, fmt.Errorf("the model gave no queries: %w", err)
	}
	return runpkg.QueriesFrom(answer, text, false), nil
}

func (c *llmClient) complete(ctx context.Context, req provider.Request) (string, error) {
	msgs := make([]chatMessage, len(req.Messages))
	for i, m := range req.Messages {
		var text strings.Builder
		for _, p := range m.Parts {
			if p.Kind == provider.PartText {
				text.WriteString(p.Text)
			}
		}
		msgs[i] = chatMessage{Role: m.Role, Content: text.String()}
	}
	payload := map[string]any{
		"model":                req.Model,
		"messages":             msgs,
		"max_tokens":           req.MaxOut,
		"stream":               false,
		"chat_template_kwargs": map[string]any{"enable_thinking": !req.NoThinking},
	}
	if len(req.Schema) > 0 { // the same request body the provider sends for a schema
		payload["response_format"] = map[string]any{"type": "json_schema", "json_schema": map[string]any{"schema": req.Schema}}
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	hr, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+"/v1/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	hr.Header.Set("Content-Type", "application/json")
	if c.key != "" {
		hr.Header.Set("Authorization", "Bearer "+c.key)
	}
	resp, err := c.http.Do(hr)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("status %d", resp.StatusCode)
	}
	var out struct {
		Choices []struct {
			Message chatMessage `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", err
	}
	if len(out.Choices) == 0 {
		return "", fmt.Errorf("no choices")
	}
	return out.Choices[0].Message.Content, nil
}
