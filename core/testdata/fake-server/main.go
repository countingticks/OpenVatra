// Command fake-server stands in for llama-server in tests: no model, no GPU.
// Modeled on llama-swap's cmd/simple-responder, but standard library only.
// It counts by a rule of its own (promptTokens), so a real count never equals core's estimate by accident.
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
)

func main() {
	port := flag.Int("port", 8080, "port to listen on")
	// core always passes these; the fake accepts and ignores them (flag exits on one it doesn't know).
	flag.String("m", "", "model file (ignored)")
	flag.String("host", "127.0.0.1", "address (ignored; the fake always binds to 127.0.0.1)")
	flag.Int("c", 0, "context size (ignored)")
	flag.String("ngl", "", "layers on the GPU (ignored)")
	flag.String("fit", "", "llama-server's own fitting (ignored)")
	flag.Int("lv", 0, "log verbosity (ignored)")
	flag.Int("fitt", 0, "fit margin (ignored)")
	flag.String("fa", "", "flash attention (ignored)")
	flag.String("ctk", "", "K cache type (ignored)")
	flag.String("ctv", "", "V cache type (ignored)")
	flag.Int("np", 0, "slots (ignored)")
	flag.Int("ub", 0, "micro batch (ignored)")
	flag.Int("t", 0, "threads (ignored)")
	flag.Int("tb", 0, "batch threads (ignored)")
	flag.Int("cache-ram", 0, "prompt cache in MiB (ignored)")
	flag.Int("ctx-checkpoints", 0, "context checkpoints kept (ignored)")
	slotSavePath := flag.String("slot-save-path", "", "folder a slot's prompt cache is saved in, ending in a separator")
	flag.Bool("cpu-moe", false, "experts in RAM (ignored)")
	flag.String("mmproj", "", "projector file (ignored)")
	flag.Bool("embeddings", false, "embedding server (ignored)")
	flag.String("spec-type", "", "speculative decoding types (ignored)")
	flag.Int("spec-draft-n-max", 0, "tokens drafted per step (ignored)")
	flag.String("ctkd", "", "draft K cache type (ignored)")
	flag.String("ctvd", "", "draft V cache type (ignored)")
	// Like a real server loading a model: /health says 503 until it is done.
	loadTime := flag.Duration("load-time", 0, "answer /health with 503 for this long")
	loadLog := flag.String("load-log", "", "copy this file to stdout before the listening line")
	stderrLog := flag.String("stderr-log", "", "copy this file to stderr first thing after the flags, before --exit")
	exitCode := flag.Int("exit", -1, "exit immediately with this code (>= 0)")
	// Chat answers; the environment variables let e2e set them through core, which passes its own environment on.
	reply := flag.String("reply", envOr("FAKE_SERVER_REPLY", "Hello from the fake model."), "the answer to a chat")
	replyFile := flag.String("reply-file", os.Getenv("FAKE_SERVER_REPLY_FILE"), "read the answer from this file (wins over --reply)")
	reasoning := flag.String("reasoning", os.Getenv("FAKE_SERVER_REASONING"), "thinking sent before the answer")
	requestLog := flag.String("request-log", os.Getenv("FAKE_SERVER_REQUEST_LOG"), "append each chat request body to this file, one JSON line each")
	delayText := flag.String("token-delay", envOr("FAKE_SERVER_TOKEN_DELAY", "0"), "wait before every chunk (a Go duration)")
	burnDefault, burnErr := burnEnv()
	burnCPU := flag.Int("burn-cpu", burnDefault, "spin this many cores while a chat streams (-1 = every logical CPU, 0 = off)")
	flag.Parse()
	if burnErr != nil || *burnCPU < -1 {
		value := fmt.Sprint(*burnCPU)
		if burnErr != nil {
			value = os.Getenv("FAKE_SERVER_BURN_CPU")
		}
		fmt.Fprintf(os.Stderr, "fake-server: bad --burn-cpu %s\n", value)
		os.Exit(2)
	}
	if *burnCPU == -1 {
		*burnCPU = runtime.NumCPU()
	}
	burn := &burner{n: *burnCPU}
	tokenDelay, err := time.ParseDuration(*delayText)
	if err != nil {
		fmt.Fprintf(os.Stderr, "fake-server: bad --token-delay %q: %v\n", *delayText, err)
		os.Exit(2)
	}

	if *replyFile != "" {
		data, err := os.ReadFile(*replyFile)
		if err != nil {
			fmt.Fprintf(os.Stderr, "fake-server: reading --reply-file: %v\n", err)
			os.Exit(2)
		}
		*reply = string(data)
	}

	if *stderrLog != "" {
		if data, err := os.ReadFile(*stderrLog); err == nil {
			os.Stderr.Write(data)
		}
	}
	if *exitCode >= 0 {
		os.Exit(*exitCode)
	}

	started := time.Now()
	var logMu sync.Mutex
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, r *http.Request) {
		if time.Since(started) < *loadTime {
			http.Error(w, `{"error":{"message":"Loading model"}}`, http.StatusServiceUnavailable)
			return
		}
		fmt.Fprint(w, `{"status":"ok"}`)
	})
	mux.HandleFunc("GET /debug/burn", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"workers":%d}`, burn.workers.Load())
	})
	mux.HandleFunc("GET /v1/models", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"object":"list","data":[]}`)
	})
	// Saving or restoring the one slot: the file has no prompt in it, only a fixed content.
	mux.HandleFunc("POST /slots/0", func(w http.ResponseWriter, r *http.Request) {
		fail := func(status int, message string) {
			w.WriteHeader(status)
			fmt.Fprintf(w, `{"error":{"code":%d,"message":%q}}`, status, message)
		}
		if *slotSavePath == "" {
			fail(http.StatusNotImplemented, "This server does not support slots action. Start it with `--slot-save-path`")
			return
		}
		var body struct {
			Filename string `json:"filename"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || body.Filename == "" {
			fail(http.StatusBadRequest, "Invalid filename")
			return
		}
		const saved = "kv cache\n"
		file := *slotSavePath + body.Filename
		name, _ := json.Marshal(body.Filename)
		switch r.URL.Query().Get("action") {
		case "save":
			if err := os.WriteFile(file, []byte(saved), 0o600); err != nil {
				fail(http.StatusInternalServerError, err.Error())
				return
			}
			fmt.Fprintf(w, `{"id_slot":0,"filename":%s,"n_saved":1,"n_written":%d}`, name, len(saved))
		case "restore":
			if _, err := os.Stat(file); err != nil {
				fail(http.StatusBadRequest, "Unable to restore slot")
				return
			}
			fmt.Fprintf(w, `{"id_slot":0,"filename":%s,"n_restored":1,"n_read":%d}`, name, len(saved))
		default:
			fail(http.StatusBadRequest, "Invalid action")
		}
	})
	notJSON := func(w http.ResponseWriter) {
		http.Error(w, `{"error":{"message":"body is not JSON"}}`, http.StatusBadRequest)
	}
	// Neither count is in the request log: that is the list of sends.
	mux.HandleFunc("POST /tokenize", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Content string `json:"content"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			notJSON(w)
			return
		}
		json.NewEncoder(w).Encode(map[string]any{"tokens": make([]int, countWords(body.Content))})
	})
	mux.HandleFunc("POST /v1/chat/completions/input_tokens", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil || !json.Valid(body) {
			notJSON(w)
			return
		}
		fmt.Fprintf(w, `{"input_tokens":%d}`, promptTokens(body))
	})
	mux.HandleFunc("POST /v1/chat/completions", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil || !json.Valid(body) {
			notJSON(w)
			return
		}
		if *requestLog != "" {
			var line bytes.Buffer
			if err := json.Compact(&line, body); err == nil {
				line.WriteByte('\n')
				logMu.Lock()
				f, err := os.OpenFile(*requestLog, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
				if err == nil {
					f.Write(line.Bytes())
					f.Close()
				}
				logMu.Unlock()
			}
		}
		burn.enter()
		defer burn.leave()
		// Like a real server, max_tokens caps the answer; thinking doesn't count here, so a title call stays short.
		var opts struct {
			MaxTokens       int  `json:"max_tokens"`
			ReturnProgress  bool `json:"return_progress"`
			TimingsPerToken bool `json:"timings_per_token"`
		}
		json.Unmarshal(body, &opts)
		w.Header().Set("Content-Type", "text/event-stream")
		fl, _ := w.(http.Flusher)
		frame := func(data string) bool {
			if tokenDelay > 0 {
				select {
				case <-time.After(tokenDelay):
				case <-r.Context().Done():
					return false
				}
			}
			if r.Context().Err() != nil {
				return false
			}
			fmt.Fprintf(w, "data: %s\n\n", data)
			if fl != nil {
				fl.Flush()
			}
			return true
		}
		predicted := 0 // chunks of thinking and text sent; a chunk is a token
		words := func(field, text string, limit int) (int, bool) {
			ws := chunks(text)
			if limit > 0 && len(ws) > limit {
				ws = ws[:limit]
			}
			for _, word := range ws {
				b, _ := json.Marshal(word)
				predicted++
				timings := ""
				if opts.TimingsPerToken {
					timings = fmt.Sprintf(`,"timings":{"predicted_n":%d}`, predicted)
				}
				if !frame(fmt.Sprintf(`{"choices":[{"delta":{%q:%s}}]%s}`, field, b, timings)) {
					return 0, false
				}
			}
			return len(ws), true
		}
		if opts.ReturnProgress {
			total := promptTokens(body)
			for _, processed := range []int{0, total} {
				if !frame(fmt.Sprintf(`{"choices":[],"prompt_progress":{"total":%d,"cache":0,"processed":%d,"time_ms":0}}`, total, processed)) {
					return
				}
			}
		}
		if _, ok := words("reasoning_content", *reasoning, 0); !ok {
			return
		}
		n, ok := words("content", *reply, opts.MaxTokens)
		if !ok {
			return
		}
		frame(`{"choices":[{"delta":{},"finish_reason":"stop"}]}`)
		frame(fmt.Sprintf(`{"choices":[],"usage":{"prompt_tokens":%d,"completion_tokens":%d},"timings":{"predicted_per_second":20}}`,
			promptTokens(body), n))
		frame("[DONE]")
	})

	if *loadLog != "" {
		data, err := os.ReadFile(*loadLog)
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		os.Stdout.Write(data)
	}
	if name := os.Getenv("FAKE_SERVER_LOG_ENV"); name != "" {
		fmt.Printf("env %s=%s\n", name, os.Getenv(name))
	}
	fmt.Printf("fake-server listening on 127.0.0.1:%d\n", *port)
	fmt.Printf("fake-server args: %s\n", strings.Join(os.Args[1:], " "))
	if err := http.ListenAndServe(fmt.Sprintf("127.0.0.1:%d", *port), mux); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// countWords is the fake's tokenizer: a token is a word.
func countWords(text string) int { return len(strings.Fields(text)) }

// promptTokens counts the prompt a chat request makes: its messages' words, 10 per message, 100 per image and 3 for the
// opening of the answer.
func promptTokens(body []byte) int {
	var req struct {
		Messages []struct {
			Content json.RawMessage `json:"content"`
		} `json:"messages"`
		AddGenerationPrompt *bool `json:"add_generation_prompt"`
	}
	json.Unmarshal(body, &req)
	n := 0
	if req.AddGenerationPrompt == nil || *req.AddGenerationPrompt {
		n = 3
	}
	for _, m := range req.Messages {
		n += 10
		var text string
		if json.Unmarshal(m.Content, &text) == nil {
			n += countWords(text)
			continue
		}
		var items []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		json.Unmarshal(m.Content, &items)
		for _, it := range items {
			switch it.Type {
			case "text":
				n += countWords(it.Text)
			case "image_url":
				n += 100
			}
		}
	}
	return n
}

// chunks splits text into runs of non-whitespace, each with the whitespace right after it; whitespace before the
// first word leads the first chunk. Joined, they give the text back byte for byte.
func chunks(text string) []string {
	var out []string
	start, seenWord, prevSpace := 0, false, false
	for i, r := range text {
		space := unicode.IsSpace(r)
		if !space && prevSpace && seenWord {
			out = append(out, text[start:i])
			start = i
		}
		if !space {
			seenWord = true
		}
		prevSpace = space
	}
	if seenWord {
		out = append(out, text[start:])
	}
	return out
}

// burnEnv reads FAKE_SERVER_BURN_CPU: unset or empty is 0.
func burnEnv() (int, error) {
	v := os.Getenv("FAKE_SERVER_BURN_CPU")
	if v == "" {
		return 0, nil
	}
	return strconv.Atoi(v)
}

// burner keeps n cores busy while at least one chat stream is active, to measure the UI on a loaded machine.
type burner struct {
	n       int
	workers atomic.Int32 // spinning right now; reads 0 only once every worker has really returned
	mu      sync.Mutex
	active  int
	stop    chan struct{}
}

func (b *burner) enter() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.active++
	if b.active != 1 || b.n == 0 {
		return
	}
	b.stop = make(chan struct{})
	for range b.n {
		go b.spin(b.stop)
	}
}

func (b *burner) leave() {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.active--
	if b.active == 0 && b.stop != nil {
		close(b.stop)
		b.stop = nil
	}
}

func (b *burner) spin(stop chan struct{}) {
	runtime.LockOSThread()
	b.workers.Add(1)
	defer b.workers.Add(-1)
	x := uint64(1)
	for {
		select {
		case <-stop:
			return
		default:
		}
		for range 100000 {
			x = x*6364136223846793005 + 1442695040888963407
		}
		if x == 0 {
			return // keeps the loop from being optimised away
		}
	}
}
