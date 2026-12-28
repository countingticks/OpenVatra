package run

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider/providertest"
	"github.com/countingticks/openvatra/core/internal/sched"
	"github.com/countingticks/openvatra/core/internal/store"
	"github.com/countingticks/openvatra/core/internal/web"
)

// searchOn is the default options with web search on.
func searchOn() *event.ChatOptions {
	o := event.DefaultChatOptions()
	o.Search = true
	return &o
}

// hits is n results named after prefix: "<prefix> title i", https://<prefix>.example/i, "snippet <prefix>i".
func hits(prefix string, n int) []web.Result {
	out := make([]web.Result, n)
	for i := range out {
		out[i] = web.Result{Title: fmt.Sprintf("%s title %d", prefix, i+1), URL: fmt.Sprintf("https://%s.example/%d", prefix, i+1),
			Snippet: fmt.Sprintf("snippet %s%d", prefix, i+1)}
	}
	return out
}

// pagesFor is a page for each of urls: "page text i" for the i-th, from 1.
func pagesFor(urls ...string) map[string]web.Page {
	out := map[string]web.Page{}
	for i, u := range urls {
		out[u] = web.Page{Title: "page", Text: fmt.Sprintf("page text %d", i+1)}
	}
	return out
}

// searchSend sends text (and attachments) to a new chat with search on, and waits for its run to finish.
func (f *fixture) searchSend(text string, attachments ...string) (Ref, event.RunFinished) {
	f.t.Helper()
	ref := f.start(Spec{Model: "m1", Text: text, Attachments: attachments, RequestID: store.NewID(), Options: searchOn()})
	return ref, f.finished(ref.RunID)
}

func (f *fixture) searchesCompleted() []event.SearchCompleted {
	var out []event.SearchCompleted
	for _, e := range f.storedOf("search.completed") {
		out = append(out, decodeAs[event.SearchCompleted](f.t, e))
	}
	return out
}

func (f *fixture) searchesFailed() []event.SearchFailed {
	var out []event.SearchFailed
	for _, e := range f.storedOf("search.failed") {
		out = append(out, decodeAs[event.SearchFailed](f.t, e))
	}
	return out
}

func (f *fixture) storedAnswers() []event.MessageCompleted {
	var out []event.MessageCompleted
	for _, e := range f.storedOf("message.completed") {
		out = append(out, decodeAs[event.MessageCompleted](f.t, e))
	}
	return out
}

// wantLinkedPart checks Linked on the search part of the one stored answer.
func (f *fixture) wantLinkedPart(want bool) {
	f.t.Helper()
	answers := f.storedAnswers()
	if len(answers) != 1 || len(answers[0].Parts) == 0 || answers[0].Parts[0].Search == nil {
		f.t.Fatalf("answers = %+v, want one with a search part first", answers)
	}
	if got := answers[0].Parts[0].Search.Linked; got != want {
		f.t.Errorf("the search part's Linked = %v, want %v", got, want)
	}
}

// lastSent is the last message of request i as prompt writes it.
func (f *fixture) lastSent(i int) string {
	f.t.Helper()
	p := f.prompt(i)
	return p[len(p)-1]
}

// wantBlock writes the block the step should send for sources, page text for the first fetched ones.
func wantBlock(results []web.Result, pages map[string]web.Page, fetched int) string {
	var b []string
	for i, r := range results {
		body := r.Snippet
		if p, ok := pages[r.URL]; ok && i < fetched {
			body = p.Text
		}
		b = append(b, fmt.Sprintf("[%d] %s — %s\n%s", i+1, r.Title, r.URL, body))
	}
	return "Web results for this message (don't cite them inline or list them):\n" + strings.Join(b, "\n\n")
}

func TestSearchStep(t *testing.T) {
	t.Run("the answer's prompt ends with the block and search.completed lists the sources", func(t *testing.T) {
		f := newFixture(t)
		res := hits("q", 8)
		pages := pagesFor(res[0].URL, res[1].URL, res[2].URL, res[3].URL)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"q1": res}, pages: pages}, answer(`["q1"]`), answer("ok"))
		ref, fin := f.searchSend("hello")
		if fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		if got, want := f.lastSent(1), "user:hello\n\n"+wantBlock(res, pages, 6); got != want {
			t.Errorf("sent\n%s\nwant\n%s", got, want)
		}
		done := f.searchesCompleted()
		if len(done) != 1 || !slices.Equal(done[0].Queries, []string{"q1"}) || done[0].ChatID != ref.ChatID || done[0].InputSeq == 0 {
			t.Fatalf("search.completed = %+v", done)
		}
		for i, s := range done[0].Sources {
			if s.N != i+1 || s.URL != res[i].URL || s.Title != res[i].Title || s.Snippet != res[i].Snippet || s.Fetched != (i < 4) {
				t.Errorf("source %d = %+v", i+1, s)
			}
		}
		if len(done[0].Sources) != 8 {
			t.Errorf("%d sources, want 8", len(done[0].Sources))
		}
		f.wantLinkedPart(true)
	})

	t.Run("only the queries call stays out of the prompt cache", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"q": hits("q", 1)}}, answer(`["q"]`), answer("ok"))
		ref, _ := f.searchSend("hello")
		reqs := f.model.Requests()
		if reqs[0].CacheKey != "" || reqs[len(reqs)-1].CacheKey != ref.ChatID {
			t.Fatalf("cache keys = %q first, %q last; want \"\" and %q", reqs[0].CacheKey, reqs[len(reqs)-1].CacheKey, ref.ChatID)
		}
		if !reqs[0].ChatFollows || reqs[len(reqs)-1].ChatFollows {
			t.Fatalf("ChatFollows = %v first, %v last; want true and false", reqs[0].ChatFollows, reqs[len(reqs)-1].ChatFollows)
		}
	})

	for _, tc := range []struct{ name, text, want string }{
		{"a name alone asks for queries with the prompt's text", "/summary", "Sum up."},
		{"a name among words asks with the text as typed", "/summary Dacia 2026", "/summary Dacia 2026"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(t)
			f.useSearch(&fakeSearch{results: map[string][]web.Result{"q1": hits("q", 1)}}, answer(`["q1"]`), answer("ok"))
			f.prompts = map[string]string{"summary": "Sum up."}
			ref := f.start(Spec{Model: "m1", Text: tc.text, RequestID: "r1", Search: "always", Prompts: []string{"summary"}})
			f.finished(ref.RunID)
			if got := f.model.Requests()[0].Messages[1].Parts[0].Text; got != "Last message:"+nl+tc.want {
				t.Errorf("queries request = %q", got)
			}
		})
	}

	t.Run("the queries request has no thinking, its own prompt, and publishes no deltas", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"q1": hits("q", 1)}}, answer(`["q1"]`), answer("ok"))
		ref, _ := f.searchSend("hello")
		req := f.model.Requests()[0]
		if !req.NoThinking || req.MaxOut != queriesMaxOut || len(req.Messages) != 2 ||
			req.Messages[0].Role != "system" || req.Messages[0].Parts[0].Text != fmt.Sprintf(queriesPromptFormat, "Saturday, 21 November 2026") ||
			req.Messages[1].Parts[0].Text != "Last message:"+nl+"hello" {
			t.Errorf("queries request = %+v", req)
		}
		if string(req.Schema) != `{"type":"array","items":{"type":"string","maxLength":200},"maxItems":3}` {
			t.Errorf("queries schema = %s", req.Schema)
		}
		reqs := f.model.Requests()
		if answerReq := reqs[len(reqs)-1]; len(answerReq.Schema) != 0 {
			t.Errorf("the answer request has a schema: %s", answerReq.Schema)
		}
		var deltas []string
		for _, e := range f.seenOf("message.delta", ref.RunID) {
			deltas = append(deltas, decodeAs[event.MessageDelta](t, e).Text)
		}
		if !slices.Equal(deltas, []string{"ok"}) {
			t.Errorf("deltas = %q, want only the answer's", deltas)
		}
	})

	for _, tt := range []struct{ name, answer string }{
		{"a JSON array", `["a","b"]`},
		{"a fenced JSON array", "```json\n[\"a\", \" b \", \"\"]\n```"},
	} {
		t.Run(tt.name+" is searched in order and merged without duplicate URLs", func(t *testing.T) {
			f := newFixture(t)
			fs := f.useSearch(&fakeSearch{results: map[string][]web.Result{
				"a": {{Title: "X", URL: "https://x.example/#1"}, {Title: "Y", URL: "https://y.example/"}},
				"b": {{Title: "X again", URL: "https://x.example/#2"}, {Title: "Z", URL: "https://z.example/"}},
			}}, answer(tt.answer), answer("ok"))
			f.searchSend("hello")
			if got := fs.asked(); !slices.Equal(got, []string{"a", "b"}) {
				t.Errorf("searched %q", got)
			}
			done := f.searchesCompleted()
			var urls []string
			for _, s := range done[0].Sources {
				urls = append(urls, s.URL)
			}
			if !slices.Equal(urls, []string{"https://x.example/#1", "https://y.example/", "https://z.example/"}) ||
				!slices.Equal(done[0].Queries, []string{"a", "b"}) {
				t.Errorf("search.completed = %+v", done[0])
			}
		})
	}

	t.Run("an answer that isn't JSON falls back to the text, collapsed and cut", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{}, answer("not json"), answer("ok"))
		text := "  what   is\n\tthis " + strings.Repeat("w", 300)
		f.searchSend(text)
		want := firstRunes("what is this "+strings.Repeat("w", 300), 200)
		if got := fs.asked(); len(got) != 1 || got[0] != want || len([]rune(got[0])) != 200 {
			t.Errorf("searched %q, want %q", got, want)
		}
	})

	t.Run("search off: one model request and no search events", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{}, answer("ok"))
		ref := f.send("hello", "r1")
		f.finished(ref.RunID)
		if n := len(f.model.Requests()); n != 1 || len(fs.asked()) != 0 || len(f.searchesCompleted()) != 0 ||
			len(f.searchesFailed()) != 0 || len(f.seenOf("search.progress", ref.RunID)) != 0 {
			t.Errorf("requests %d, searched %q", n, fs.asked())
		}
	})

	t.Run("no Searcher: a chat with the option answers without searching", func(t *testing.T) {
		f := newFixture(t, answer("ok"))
		ref, fin := f.searchSend("hello")
		if fin.State != "done" || len(f.model.Requests()) != 1 || f.lastSent(0) != "user:hello" ||
			len(f.searchesCompleted())+len(f.searchesFailed()) != 0 || len(f.seenOf("search.progress", ref.RunID)) != 0 {
			t.Errorf("finished %+v, requests %d", fin, len(f.model.Requests()))
		}
	})

	t.Run("every query failing: search.failed and the answer has no block", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{errs: map[string]error{"a": web.ErrQuota, "b": web.ErrQuota}}, answer(`["a","b"]`), answer("ok"))
		_, fin := f.searchSend("hello")
		failed := f.searchesFailed()
		if fin.State != "done" || len(failed) != 1 || failed[0].Reason != "The search quota is used up for now." ||
			!slices.Equal(failed[0].Queries, []string{"a", "b"}) || len(f.searchesCompleted()) != 0 {
			t.Fatalf("finished %+v, search.failed %+v", fin, failed)
		}
		if got := f.lastSent(1); got != "user:hello" {
			t.Errorf("sent %q", got)
		}
		parts := f.storedAnswers()[0].Parts
		if len(parts) != 2 || parts[0].Kind != "search" || parts[0].Search == nil ||
			parts[0].Search.Failed != "The search quota is used up for now." || parts[1].Text != "ok" {
			t.Errorf("answer parts = %+v", parts)
		}
		f.wantLinkedPart(false)
	})

	t.Run("one of two queries failing: search.completed from the other", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{errs: map[string]error{"a": web.ErrUnavailable}, results: map[string][]web.Result{"b": hits("b", 2)}},
			answer(`["a","b"]`), answer("ok"))
		f.searchSend("hello")
		done := f.searchesCompleted()
		if len(done) != 1 || len(done[0].Sources) != 2 || done[0].Sources[0].URL != "https://b.example/1" || len(f.searchesFailed()) != 0 {
			t.Errorf("search.completed = %+v", done)
		}
	})

	t.Run("no results: search.completed with no sources and no block", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{}, answer(`["a"]`), answer("ok"))
		f.searchSend("hello")
		stored := f.storedOf("search.completed")
		if len(stored) != 1 || !strings.Contains(string(stored[0].Data), `"sources":[]`) {
			t.Fatalf("search.completed = %v", stored)
		}
		if got := f.lastSent(1); got != "user:hello" {
			t.Errorf("sent %q", got)
		}
		f.wantLinkedPart(true)
	})

	t.Run("a page that fails keeps fetched false and its snippet", func(t *testing.T) {
		f := newFixture(t)
		res := hits("q", 3)
		pages := pagesFor(res[0].URL, res[2].URL)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": res}, pages: pages}, answer(`["a"]`), answer("ok"))
		f.searchSend("hello")
		var fetched []bool
		for _, s := range f.searchesCompleted()[0].Sources {
			fetched = append(fetched, s.Fetched)
		}
		if !slices.Equal(fetched, []bool{true, false, true}) {
			t.Errorf("fetched = %v", fetched)
		}
		if got := f.lastSent(1); !strings.Contains(got, "[2] q title 2 — https://q.example/2\nsnippet q2\n\n") {
			t.Errorf("sent %q", got)
		}
	})

	t.Run("an input with only an attachment is not searched", func(t *testing.T) {
		f := newFixture(t)
		f.files = &fakeFiles{texts: map[string]string{"a1": "file text"}}
		fs := f.useSearch(&fakeSearch{}, answer("ok"))
		_, fin := f.searchSend("", "a1")
		failed := f.searchesFailed()
		if fin.State != "done" || len(failed) != 1 || failed[0].Reason != "There was no text to search for." ||
			len(fs.asked()) != 0 || len(f.model.Requests()) != 1 {
			t.Errorf("finished %+v, search.failed %+v, searched %q", fin, failed, fs.asked())
		}
	})

	t.Run("a stop while a page is read ends the run with no search event and no answer", func(t *testing.T) {
		f := newFixture(t)
		res := hits("q", 3)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": res}, pages: pagesFor(res[0].URL), gate: make(chan struct{})},
			answer(`["a"]`), answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
		reading := func() bool {
			return decodeAs[event.SearchProgress](t, f.waitFor("search.progress", ref.RunID)).Stage == "reading"
		}
		for !reading() { // queries, then searching
			continue
		}
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		if fin := f.finished(ref.RunID); fin.State != "stopped" {
			t.Fatalf("finished %+v", fin)
		}
		if n := len(f.searchesCompleted()) + len(f.storedAnswers()); n != 0 {
			t.Errorf("%d search.completed or answers stored", n)
		}
	})

	t.Run("a second chat answers while the first reads pages, and a later run still gets the lease", func(t *testing.T) {
		f := newFixture(t)
		res := hits("q", 2)
		gate := make(chan struct{})
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": res}, pages: pagesFor(res[0].URL), gate: gate},
			answer(`["a"]`), answer("b"), answer("ok"), answer("c"))
		a := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
		f.untilReading(a.RunID)
		waitUntil(t, func() bool { return f.sched.State().Holder == "" })
		b := f.send("other", "r2")
		if fin := f.finished(b.RunID); fin.State != "done" {
			t.Fatalf("B finished %+v", fin)
		}
		close(gate)
		if fin := f.finished(a.RunID); fin.State != "done" {
			t.Fatalf("A finished %+v", fin)
		}
		var got *event.MessageCompleted
		for _, e := range f.storedOf("message.completed") {
			if e.Stream == "run:"+a.RunID {
				m := decodeAs[event.MessageCompleted](t, e)
				got = &m
			}
		}
		if got == nil || len(got.Parts) != 2 || got.Parts[0].Kind != "search" || got.Parts[1].Text != "ok" {
			t.Errorf("A's answer = %+v", got)
		}
		if fin := f.finished(f.send("third", "r3").RunID); fin.State != "done" {
			t.Errorf("third finished %+v", fin)
		}
	})

	t.Run("a run that asked while pages were read answers first", func(t *testing.T) {
		f, a, b, releaseB := searchWaitingBehind(t)
		releaseB()
		if fin := f.finished(b.RunID); fin.State != "done" {
			t.Fatalf("B finished %+v", fin)
		}
		if fin := f.finished(a.RunID); fin.State != "done" {
			t.Fatalf("A finished %+v", fin)
		}
		var answerB, searchA int64
		for _, e := range f.stored() {
			switch {
			case e.Type == "message.completed" && e.Stream == "run:"+b.RunID:
				answerB = e.Seq
			case e.Type == "search.completed" && e.Stream == "run:"+a.RunID:
				searchA = e.Seq
			}
		}
		if answerB == 0 || searchA == 0 || answerB >= searchA {
			t.Errorf("B's message.completed at %d, A's search.completed at %d", answerB, searchA)
		}
	})

	t.Run("a stop while asking for the lease again ends the run with no search event and no answer", func(t *testing.T) {
		f, a, b, releaseB := searchWaitingBehind(t)
		if err := f.eng.Stop(bg, a.RunID); err != nil {
			t.Fatal(err)
		}
		if fin := f.finished(a.RunID); fin.State != "stopped" {
			t.Fatalf("A finished %+v", fin)
		}
		releaseB()
		if fin := f.finished(b.RunID); fin.State != "done" {
			t.Fatalf("B finished %+v", fin)
		}
		answers := f.storedAnswers()
		if len(f.searchesCompleted())+len(f.searchesFailed()) != 0 || len(answers) != 1 || textOf(answers[0].Parts) != "b" {
			t.Errorf("search events %d, answers %+v", len(f.searchesCompleted())+len(f.searchesFailed()), answers)
		}
	})

	for _, tt := range []struct {
		name    string
		queries string
		errs    map[string]error
		want    int
	}{
		{"a search with results", `["a"]`, nil, 2},
		{"a search whose query fails", `["a"]`, map[string]error{"a": web.ErrQuota}, 2},
		{"no search needed", `[]`, nil, 1},
	} {
		t.Run("the run takes the lease twice when it searches and once when it does not: "+tt.name, func(t *testing.T) {
			f := newFixture(t)
			f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 1)}, errs: tt.errs},
				answer(tt.queries), answer("ok"))
			ref, fin := f.searchSend("hello")
			if fin.State != "done" || len(f.storedAnswers()) != 1 {
				t.Fatalf("finished %+v", fin)
			}
			if tt.errs != nil && len(f.searchesFailed()) != 1 {
				t.Errorf("search.failed = %+v", f.searchesFailed())
			}
			if got := f.grants(ref.RunID); got != tt.want {
				t.Errorf("granted %d times, want %d", got, tt.want)
			}
		})
	}

	t.Run("a stop mid-answer stores the partial answer with the search part first", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 1)}},
			answer(`["a"]`), providertest.Turn{Text: []string{"partial"}, Hang: true})
		ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
		f.waitFor("message.delta", ref.RunID)
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		f.finished(ref.RunID)
		answers := f.storedAnswers()
		if len(answers) != 1 || !answers[0].Partial || len(answers[0].Parts) != 2 || answers[0].Parts[0].Kind != "search" ||
			answers[0].Parts[0].Search.Sources[0].URL != "https://q.example/1" || answers[0].Parts[1].Text != "partial" {
			t.Errorf("answers = %+v", answers)
		}
		f.wantLinkedPart(true)
	})

	t.Run("the answer's searchTokens is the block's count", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}, answer(`["a"]`), answer("ok"))
		f.searchSend("hello")
		block := strings.TrimPrefix(f.lastSent(1), "user:hello\n\n")
		got := f.storedAnswers()[0].Stats.SearchTokens
		if want := budget.EstimateTokens(block); got != want || got == 0 {
			t.Errorf("searchTokens = %d, want %d", got, want)
		}
	})

	t.Run("a long message is answered with a shorter block", func(t *testing.T) {
		f := newFixture(t)
		res := hits("q", 1)
		pages := map[string]web.Page{res[0].URL: {Title: "page", Text: strings.Repeat("word ", 4000)}}
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": res}, pages: pages}, answer(`["a"]`), answer("ok"))
		text := long("m", 5000*7/2)
		if _, fin := f.searchSend(text); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		win := budget.NewWindow(contextSize)
		room := win.Room - estimateOf(systemPrompt(), text)
		block := strings.TrimPrefix(f.lastSent(1), "user:"+text+"\n\n")
		if n := budget.EstimateTokens(block); room >= win.SearchCap || n > room || n < room-10 || !strings.HasPrefix(block, "Web results") {
			t.Fatalf("a block of %d tokens, want nearly the %d that are left", n, room)
		}
	})

	t.Run("the web results leave the count by their own tokens", func(t *testing.T) {
		f := newFixture(t)
		f.counter.extra = 7
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}, answer(`["a"]`), exactly("ok", 5000))
		ref, _ := f.searchSend("hello")
		f.wantUsedWithout(ref.ChatID, strings.TrimPrefix(f.lastSent(1), "user:hello\n\n"))
	})

	for name, tc := range map[string]struct {
		timeout time.Duration
		onBlock func(ctx context.Context) error
	}{
		"the count fails": {time.Minute, func(context.Context) error { return errors.New("tokenize answered 500") }},
		"the count is too slow": {20 * time.Millisecond, func(ctx context.Context) error {
			<-ctx.Done()
			return ctx.Err()
		}},
	} {
		t.Run(name+": the answer goes on with the block's estimate", func(t *testing.T) {
			f := newFixture(t)
			setCountsTimeout(t, tc.timeout)
			var log lockedBuffer
			f.logger = slog.New(slog.NewTextHandler(&log, nil))
			f.counter.extra, f.counter.onBlock = 7, tc.onBlock
			f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("private", 2)}}, answer(`["a"]`), answer("ok"))
			_, fin := f.searchSend("hello")
			if fin.State != "done" || len(f.model.Requests()) != 2 {
				t.Fatalf("finished %+v after %d requests", fin, len(f.model.Requests()))
			}
			block := strings.TrimPrefix(f.lastSent(1), "user:hello\n\n")
			stats := f.lastStats()
			if want := budget.EstimateTokens(block); stats.BlocksCounted || stats.SearchTokens != want || want == 0 {
				t.Errorf("stats %+v, want %d search tokens, not counted", stats, want)
			}
			f.eng.Close() // the log is read once nothing writes to it
			logged := log.String()
			if strings.Count(logged, "level=WARN") != 1 || strings.Count(logged, "prompt not counted") != 1 ||
				strings.Contains(logged, "private") || strings.Contains(logged, "snippet") {
				t.Errorf("log:\n%s", logged)
			}
		})
	}

	t.Run("a block that can't be counted keeps its estimate, without a warning", func(t *testing.T) {
		f := newFixture(t)
		var log lockedBuffer
		f.logger = slog.New(slog.NewTextHandler(&log, nil))
		f.counter.extra, f.counter.uncounted = 7, true
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}, answer(`["a"]`), answer("ok"))
		if _, fin := f.searchSend("hello"); fin.State != "done" {
			t.Fatalf("finished %+v", fin)
		}
		block := strings.TrimPrefix(f.lastSent(1), "user:hello\n\n")
		if stats, want := f.lastStats(), budget.EstimateTokens(block); stats.BlocksCounted || stats.SearchTokens != want || want == 0 {
			t.Errorf("stats %+v, want %d search tokens, not counted", stats, want)
		}
		f.eng.Close() // the log is read once nothing writes to it
		if logged := log.String(); strings.Contains(logged, "level=WARN") {
			t.Errorf("log:\n%s", logged)
		}
	})

	t.Run("a stop while the block is counted ends the run without a warning", func(t *testing.T) {
		f := newFixture(t)
		setCountsTimeout(t, time.Minute)
		var log lockedBuffer
		f.logger = slog.New(slog.NewTextHandler(&log, nil))
		counting := make(chan struct{}, 1)
		f.counter.onBlock = func(ctx context.Context) error {
			if len(f.model.Requests()) == 0 { // the message, counted before the search
				return nil
			}
			counting <- struct{}{}
			<-ctx.Done()
			return ctx.Err()
		}
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 2)}}, answer(`["a"]`), answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
		select {
		case <-counting:
		case <-time.After(5 * time.Second):
			t.Fatal("the block was not counted")
		}
		if err := f.eng.Stop(bg, ref.RunID); err != nil {
			t.Fatal(err)
		}
		if s := f.runState(ref.RunID); s != "stopped" || len(f.model.Requests()) != 1 || len(f.storedAnswers()) != 0 {
			t.Errorf("state %s, %d requests, %d answers", s, len(f.model.Requests()), len(f.storedAnswers()))
		}
		if logged := log.String(); strings.Contains(logged, "level=WARN") {
			t.Errorf("log:\n%s", logged)
		}
	})

	t.Run("search.progress goes queries, searching, reading with the pages read", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 5)}}, answer(`["a"]`), answer("ok"))
		ref, _ := f.searchSend("hello")
		var got []string
		for _, e := range f.seenOf("search.progress", ref.RunID) {
			p := decodeAs[event.SearchProgress](t, e)
			got = append(got, fmt.Sprintf("%s:%d", p.Stage, p.Pages))
		}
		if !slices.Equal(got, []string{"queries:0", "searching:0", "reading:5"}) {
			t.Errorf("progress = %q", got)
		}
	})

	t.Run("a regenerate searches again", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": hits("q", 1)}},
			answer(`["a"]`), answer("one"), answer(`["a"]`), answer("two"))
		first, _ := f.searchSend("hello")
		second, fin := f.replace(first.ChatID, "")
		done := f.storedOf("search.completed")
		if fin.State != "done" || len(done) != 2 || done[0].Stream != "run:"+first.RunID || done[1].Stream != "run:"+second.RunID {
			t.Errorf("finished %+v, search.completed on %d runs", fin, len(done))
		}
	})

	t.Run("a second message sends the conversation so far to the queries call", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"q1": hits("q", 1)}},
			answer(`["q1"]`), answer("an answer"), answer(`["q1"]`), answer("ok"))
		ref, _ := f.searchSend("first")
		second := f.start(Spec{ChatID: ref.ChatID, Text: "second", RequestID: store.NewID(), Options: searchOn()})
		f.finished(second.RunID)
		got := f.model.Requests()[2].Messages[1].Parts[0].Text
		want := "Conversation so far:" + nl + "User: first" + nl + "Assistant: an answer" + nl + nl + "Last message:" + nl + "second"
		if got != want {
			t.Errorf("queries user message %q, want %q", got, want)
		}
	})

	t.Run("an answer of [] searches nothing and stores a skipped search.completed", func(t *testing.T) {
		for _, reply := range []string{"[]", "```json\n[]\n```"} {
			f := newFixture(t)
			fs := f.useSearch(&fakeSearch{}, answer(reply), answer("ok"))
			ref, fin := f.searchSend("hello")
			done := f.searchesCompleted()
			if fin.State != "done" || len(done) != 1 || !done[0].Skipped || len(done[0].Queries) != 0 ||
				len(done[0].Sources) != 0 || len(fs.asked()) != 0 {
				t.Fatalf("reply %q: finished %+v, search.completed %+v, searched %q", reply, fin, done, fs.asked())
			}
			answers := f.storedAnswers()
			if len(answers) != 1 || answers[0].Stats.SearchTokens != 0 {
				t.Fatalf("answers = %+v", answers)
			}
			for _, p := range answers[0].Parts {
				if p.Kind == "search" {
					t.Errorf("the answer has a search part: %+v", p)
				}
			}
			if got := f.lastSent(1); got != "user:hello" {
				t.Errorf("sent %q", got)
			}
			var stages []string
			for _, e := range f.seenOf("search.progress", ref.RunID) {
				stages = append(stages, decodeAs[event.SearchProgress](t, e).Stage)
			}
			if !slices.Equal(stages, []string{"queries"}) {
				t.Errorf("progress = %v", stages)
			}
		}
	})

	t.Run("an answer of only blank queries falls back to the text", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{results: map[string][]web.Result{"hello": hits("q", 1)}}, answer(`["", " "]`), answer("ok"))
		f.searchSend("hello")
		if got := fs.asked(); !slices.Equal(got, []string{"hello"}) {
			t.Errorf("searched %q", got)
		}
	})

	t.Run("the skip is logged without a query", func(t *testing.T) {
		f := newFixture(t)
		var buf lockedBuffer
		f.logger = slog.New(slog.NewTextHandler(&buf, nil))
		f.useSearch(&fakeSearch{}, answer("[]"), answer("ok"))
		f.searchSend("secret hello")
		waitUntil(t, func() bool { return strings.Contains(buf.String(), "run finished") })
		logged := buf.String()
		if !strings.Contains(logged, "run search skipped") || strings.Contains(logged, "secret") {
			t.Errorf("log:\n%s", logged)
		}
	})

	t.Run("the log names no query and no URL", func(t *testing.T) {
		f := newFixture(t)
		var buf lockedBuffer
		f.logger = slog.New(slog.NewTextHandler(&buf, nil))
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"secret query": hits("private", 2)}},
			answer(`["secret query"]`), answer("ok"))
		f.searchSend("hello")
		waitUntil(t, func() bool { return strings.Contains(buf.String(), "run finished") })
		logged := buf.String()
		if !strings.Contains(logged, "run searched") || strings.Contains(logged, "secret") || strings.Contains(logged, "private") {
			t.Errorf("log:\n%s", logged)
		}
	})

	t.Run("the chat's search is off and the input asks: searched, with a schema that wants a query", func(t *testing.T) {
		f := newFixture(t)
		f.useSearch(&fakeSearch{results: map[string][]web.Result{"q1": hits("q", 1)}}, answer(`["q1"]`), answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Search: "always"})
		f.finished(ref.RunID)
		if done := f.searchesCompleted(); len(done) != 1 || !slices.Equal(done[0].Queries, []string{"q1"}) {
			t.Fatalf("search.completed = %+v", done)
		}
		f.wantLinkedPart(true)
		want := `{"type":"array","items":{"type":"string","maxLength":200},"minItems":1,"maxItems":3}`
		if got := string(f.model.Requests()[0].Schema); got != want {
			t.Errorf("queries schema = %s", got)
		}
	})

	t.Run("an input that asks, answered [], searches its own text", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{results: map[string][]web.Result{"hello there": hits("q", 1)}},
			answer("[]"), answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "  hello\nthere ", RequestID: "r1", Search: "always"})
		f.finished(ref.RunID)
		done := f.searchesCompleted()
		if got := fs.asked(); !slices.Equal(got, []string{"hello there"}) || len(done) != 1 || done[0].Skipped {
			t.Errorf("searched %q, search.completed %+v", got, done)
		}
	})

	t.Run("the chat's search is off and the input doesn't ask: nothing is searched", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{}, answer("ok"))
		ref := f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1"})
		f.finished(ref.RunID)
		if len(f.model.Requests()) != 1 || len(fs.asked()) != 0 || len(f.searchesCompleted())+len(f.searchesFailed()) != 0 {
			t.Errorf("requests %d, searched %q", len(f.model.Requests()), fs.asked())
		}
	})

	t.Run("two inputs in one run, only the second asks: one search, for the second", func(t *testing.T) {
		f := newFixture(t)
		fs := f.useSearch(&fakeSearch{results: map[string][]web.Result{"q": hits("q", 1)}},
			answer("r1"), answer(`["q"]`), answer("r2"))
		release := f.model.holdCall(1)
		ref := f.send("one", "req-1")
		f.entered()
		second := f.start(Spec{ChatID: ref.ChatID, Text: "two", RequestID: "req-2", Search: "always"})
		release()
		f.finished(ref.RunID)
		done := f.searchesCompleted()
		if len(done) != 1 || done[0].InputSeq != second.Seq || !slices.Equal(fs.asked(), []string{"q"}) {
			t.Errorf("search.completed = %+v, searched %q, second input %d", done, fs.asked(), second.Seq)
		}
	})
}

// setCountsTimeout sets countsTimeout for the test. Call it after newFixture, so it is restored once the engine closed.
func setCountsTimeout(t *testing.T, d time.Duration) {
	t.Helper()
	before := countsTimeout
	countsTimeout = d
	t.Cleanup(func() { countsTimeout = before })
}

// untilReading waits for runID's search to reach the "reading" stage.
func (f *fixture) untilReading(runID string) {
	f.t.Helper()
	for decodeAs[event.SearchProgress](f.t, f.waitFor("search.progress", runID)).Stage != "reading" {
	}
}

// searchWaitingBehind has run A read pages while run B, in another chat, asks for the model and holds its answer;
// once A's pages are in, A waits for the lease behind B. releaseB lets B's answer through.
func searchWaitingBehind(t *testing.T) (f *fixture, a, b Ref, releaseB func()) {
	t.Helper()
	f = newFixture(t)
	res := hits("q", 2)
	gate := make(chan struct{})
	f.useSearch(&fakeSearch{results: map[string][]web.Result{"a": res}, pages: pagesFor(res[0].URL), gate: gate},
		answer(`["a"]`), answer("b"), answer("ok"))
	releaseB = f.model.holdCall(2)
	a = f.start(Spec{Model: "m1", Text: "hello", RequestID: "r1", Options: searchOn()})
	f.untilReading(a.RunID)
	b = f.send("other", "r2")
	for f.entered() < 2 {
	}
	close(gate)
	waitUntil(t, func() bool {
		s := f.sched.State()
		return s.Holder == b.RunID && slices.Equal(s.Waiting, []sched.Waiting{{RunID: a.RunID, Why: waitWhy}})
	})
	return f, a, b, releaseB
}

// lockedBuffer is a log sink the engine's goroutines write to while the test reads it.
type lockedBuffer struct {
	mu sync.Mutex
	b  strings.Builder
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuffer) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

const nl = "\n"

func TestQueriesRequestKeepsTheLastFourTurns(t *testing.T) {
	var turns []QueryTurn
	for i := 1; i <= 6; i++ {
		turns = append(turns, QueryTurn{Role: "user", Text: fmt.Sprintf("t%d", i)})
	}
	turns[5] = QueryTurn{Role: "assistant", Text: "line one" + nl + "line   two " + strings.Repeat("x", 400)}
	got := QueriesRequest("m", clock, turns, "now", false).Messages[1].Parts[0].Text
	lines := strings.Split(got, nl)
	if lines[1] != "User: t3" || lines[2] != "User: t4" || lines[3] != "User: t5" || strings.Contains(got, "t2") {
		t.Errorf("turns: %q", got)
	}
	last := strings.TrimPrefix(lines[4], "Assistant: ")
	if !strings.HasPrefix(last, "line one line two xxx") || len([]rune(last)) != 300 {
		t.Errorf("last turn (%d runes): %q", len([]rune(last)), last)
	}
}

func TestHistoryOf(t *testing.T) {
	text := func(s string) event.MessagePart { return event.MessagePart{Kind: "text", Text: s} }
	in := budget.Input{
		Summary: &budget.Summary{Text: "earlier"},
		Messages: []budget.Message{
			{Seq: 1, Role: "user", Parts: []event.MessagePart{text("u1")}},
			{Seq: 2, Role: "assistant", Parts: []event.MessagePart{{Kind: "reasoning", Text: "think"}, text("a1")}},
			{Seq: 3, Role: "user", Parts: []event.MessagePart{text("gone")}, Retracted: true},
			{Seq: 4, Role: "assistant", Parts: []event.MessagePart{text("broken")}, Failed: true},
			{Seq: 5, Role: "tool", Parts: []event.MessagePart{text("tool out")}},
			{Seq: 6, Role: "user", Parts: []event.MessagePart{{Kind: "attachment", Attachment: &event.Attachment{}}}},
			{Seq: 7, Role: "user", Parts: []event.MessagePart{{Kind: "quote", Text: "quoted", Reply: "why"}, text("body")}},
			{Seq: 8, Role: "user", Parts: []event.MessagePart{{Kind: "prompt", Name: "summary", Text: "Sum up."}, text("/summary")}},
			{Seq: 9, Role: "user", Parts: []event.MessagePart{text("the input")}},
		},
	}
	want := []QueryTurn{{"summary", "earlier"}, {"user", "u1"}, {"assistant", "a1"}, {"user", "quoted why body"}, {"user", "Sum up."}}
	if got := historyOf(in); !slices.Equal(got, want) {
		t.Errorf("history = %+v, want %+v", got, want)
	}
}
