package llamacpp

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/countingticks/openvatra/core/internal/provider"
)

var _ provider.Counter = (*Provider)(nil)

// countTimeout bounds one count by the server. Measured: 200 ms for 140,000 tokens.
const countTimeout = 2 * time.Second

// tokenizeTimeout bounds one call of Config.Tokenize. Measured: about 1 s for 1 MB of text.
const tokenizeTimeout = 10 * time.Second

// Ready reports whether the chat slot serves model as the next prompt would find it.
func (p *Provider) Ready(model string) bool {
	_, ok := p.counting(model)
	return ok
}

// counting is the address of the loaded server that model's next prompt would meet; false = there is none. It only
// looks: a count is no request of the slot's, so it never waits behind an answer, never puts off an unload and sends
// no signal, which could start the next count.
func (p *Provider) counting(model string) (baseURL string, ok bool) {
	key := ""
	if p.cfg.Key != nil {
		key = p.cfg.Key(model, false)
	}
	s := &p.slots[provider.KindChat]
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.serves(model, key) {
		return "", false
	}
	select {
	case <-s.cur.ready:
	default:
		return "", false // still loading
	}
	if s.cur.err != nil {
		return "", false
	}
	return s.cur.inst.BaseURL(), true
}

// CountTexts counts each text with the model's tokenizer: by its server when it is loaded, else by Config.Tokenize, which
// never follows a server that failed. One failing fails them all.
func (p *Provider) CountTexts(ctx context.Context, model string, texts []string) ([]int, error) {
	base, ok := p.counting(model)
	if !ok {
		if p.cfg.Tokenize == nil {
			return nil, provider.ErrNotLoaded
		}
		ctx, cancel := context.WithTimeout(ctx, tokenizeTimeout)
		defer cancel()
		return p.cfg.Tokenize(ctx, model, texts)
	}
	counts := make([]int, len(texts))
	for i, text := range texts {
		if text == "" {
			continue
		}
		var out struct {
			Tokens []json.RawMessage `json:"tokens"` // ids, or objects when pieces are asked for
		}
		if err := p.count(ctx, base+"/tokenize", map[string]any{"content": text}, &out); err != nil {
			return nil, err
		}
		counts[i] = len(out.Tokens)
	}
	return counts, nil
}

// CountRequest counts req's prompt as Complete would send it.
func (p *Provider) CountRequest(ctx context.Context, req provider.Request) (int, error) {
	base, ok := p.counting(req.Model)
	if !ok {
		return 0, provider.ErrNotLoaded
	}
	body, err := p.promptBody(ctx, req)
	if err != nil {
		return 0, err
	}
	if n := len(req.Messages); n > 0 && req.Messages[n-1].Role == "assistant" {
		body["add_generation_prompt"] = false
	}
	var out struct {
		InputTokens int `json:"input_tokens"`
	}
	if err := p.count(ctx, base+"/v1/chat/completions/input_tokens", body, &out); err != nil {
		return 0, err
	}
	return out.InputTokens, nil
}

// count asks the server for one count. Its error never holds the answer's body, which may repeat the user's text.
func (p *Provider) count(ctx context.Context, url string, body, out any) error {
	ctx, cancel := context.WithTimeout(ctx, countTimeout)
	defer cancel()
	status, err := p.post(ctx, url, body, out)
	if err != nil {
		return err
	}
	if status != http.StatusOK {
		return fmt.Errorf("count answered %d", status)
	}
	return nil
}
