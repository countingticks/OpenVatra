package run

import (
	"strings"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/provider"
)

// live is a run's answer so far. mu is held while a delta is added and published, and while Partials reads, so a
// client that subscribes and then asks for the partial sees every delta exactly once (dropping n ≤ the partial's).
type live struct {
	mu              sync.Mutex
	stream          string
	n               int // the run's delta counter, from 1; never reset within the run
	text, reasoning strings.Builder
	// reasoningFrom and reasoningTo bound the answer's thinking: the first reasoning delta to the first text delta
	// (or the last reasoning delta when no text follows).
	reasoningFrom, reasoningTo time.Time
	progressAt                 time.Time // when the last prompt.progress was published; zero = none yet

	log   event.Log
	timer func(time.Duration, func()) func() bool
	// pending is the text of one kind received but not yet published; it is also in text or reasoning.
	pending     strings.Builder
	pendingKind provider.PartKind
	stopTimer   func() bool // nil = no flush armed
	closed      bool        // the run's worker is gone: a timer firing now publishes nothing

	// looped is the kind of text ("text" or "reasoning") that ended in a loop during the current call, "" = none.
	// add cut the loop, published the rest as message.partial, called onLoop to end the call and drops its later
	// deltas. textChecked and reasoningChecked are the lengths last checked for a loop.
	looped                        string
	onLoop                        func()
	textChecked, reasoningChecked int

	tokens        tokenCount // of the answer so far, over all its calls
	pendingTokens tokenCount // tokens after the last delta in pending
	uncounted     bool       // a delta of this answer came without a number: no event of it carries one from there on
	marks         []tokenMark
	// Of the current call: the server's number at the last delta, and which kinds of text came.
	callTokens               int
	callThought, callHasText bool
}

// tokenCount splits the server's count of an answer; both 0 = it didn't say.
type tokenCount struct{ answer, thinking int }

// tokenMark is what one delta added, kept so that a cut can take it back.
type tokenMark struct {
	kind  provider.PartKind
	end   int // length of the text of its kind up to and with the delta
	added tokenCount
}

// progressEvery and progressMin throttle prompt.progress and skip prompts short enough to need none. deltaEvery is
// how long answer text may wait before it is published, so a fast model sends fewer, larger deltas.
const (
	progressEvery = 200 * time.Millisecond
	progressMin   = 1024
	deltaEvery    = 30 * time.Millisecond
)

// add keeps the delta's text and publishes it, all under the live lock. The first reasoning and the first text
// token go out at once; the rest waits in pending and goes out together at most deltaEvery later.
func (l *live) add(log event.Log, now func() time.Time, chatID string) func(provider.Delta) {
	return func(d provider.Delta) {
		if pr := d.Progress; pr != nil {
			total, processed := pr.Total-pr.Cached, max(0, pr.Processed-pr.Cached)
			if total < progressMin {
				return
			}
			l.mu.Lock()
			defer l.mu.Unlock()
			// The last, 100 % report may be dropped: the first token replaces the line anyway.
			if t := now(); l.progressAt.IsZero() || t.Sub(l.progressAt) >= progressEvery {
				l.progressAt = t
				log.Publish(l.stream, event.PromptProgress{ChatID: chatID, Processed: processed, Total: total})
			}
			return
		}
		if d.Text == "" || (d.Kind != provider.PartText && d.Kind != provider.PartReasoning) {
			return
		}
		l.mu.Lock()
		defer l.mu.Unlock()
		if l.looped != "" {
			return // the call is being cancelled; what it still sends is more of the loop
		}
		var first bool
		if d.Kind == provider.PartText {
			first = l.text.Len() == 0
			if first && !l.reasoningFrom.IsZero() {
				l.reasoningTo = now()
			}
			l.text.WriteString(d.Text)
		} else {
			first = l.reasoning.Len() == 0
			if l.text.Len() == 0 {
				if l.reasoningFrom.IsZero() {
					l.reasoningFrom = now()
				}
				l.reasoningTo = now()
			}
			l.reasoning.WriteString(d.Text)
		}
		l.countLocked(d)
		if l.cutLoopLocked(d.Kind) {
			return
		}
		if first || (l.pending.Len() > 0 && l.pendingKind != d.Kind) {
			l.flushLocked() // waiting text of the other kind keeps its place before this one
		}
		l.pending.WriteString(d.Text)
		l.pendingKind, l.pendingTokens = d.Kind, l.tokens
		if first {
			l.flushLocked()
			return
		}
		if l.stopTimer == nil {
			l.stopTimer = l.timer(deltaEvery, func() {
				l.mu.Lock()
				defer l.mu.Unlock()
				if l.closed {
					return
				}
				l.stopTimer = nil
				l.flushLocked()
			})
		}
	}
}

// flushLocked publishes the waiting text as one delta with the next n and disarms the timer. The caller holds mu.
func (l *live) flushLocked() {
	if l.pending.Len() == 0 {
		return
	}
	l.n++
	t := l.pendingTokens
	if l.pendingKind == provider.PartText {
		l.log.Publish(l.stream, event.MessageDelta{Text: l.pending.String(), N: l.n, AnswerTokens: t.answer, ThinkingTokens: t.thinking})
	} else {
		l.log.Publish(l.stream, event.ReasoningDelta{Text: l.pending.String(), N: l.n, AnswerTokens: t.answer, ThinkingTokens: t.thinking})
	}
	l.pending.Reset()
	if l.stopTimer != nil {
		l.stopTimer()
		l.stopTimer = nil
	}
}

// countLocked adds what d brought to the answer's tokens. d's text is already in text or reasoning. The caller holds mu.
func (l *live) countLocked(d provider.Delta) {
	if l.uncounted {
		return
	}
	if d.Tokens <= 0 {
		// Half a count would look exact.
		l.uncounted, l.tokens, l.marks = true, tokenCount{}, nil
		return
	}
	n := d.Tokens - l.callTokens
	l.callTokens = d.Tokens
	m := tokenMark{kind: d.Kind, end: l.reasoning.Len()}
	if d.Kind == provider.PartText {
		m.end = l.text.Len()
	}
	switch {
	case d.Kind == provider.PartText && !l.callHasText && l.callThought:
		m.added = tokenCount{answer: 1, thinking: n - 1} // the closing marker of the thinking belongs to it
	case d.Kind == provider.PartReasoning && !l.callHasText:
		m.added.thinking = n
	default:
		m.added.answer = n
	}
	if d.Kind == provider.PartText {
		l.callHasText = true
	} else {
		l.callThought = true
	}
	l.tokens.answer += m.added.answer
	l.tokens.thinking += m.added.thinking
	l.marks = append(l.marks, m)
}

// uncountLocked takes back the tokens of the deltas of kind after the first one that reaches cut. The caller holds mu.
func (l *live) uncountLocked(kind provider.PartKind, cut int) {
	kept, reached := l.marks[:0], false
	for _, m := range l.marks {
		if m.kind == kind {
			if reached {
				l.tokens.answer -= m.added.answer
				l.tokens.thinking -= m.added.thinking
				continue
			}
			if m.end >= cut {
				m.end, reached = cut, true
			}
		}
		kept = append(kept, m)
	}
	l.marks = kept
}

// clearLocked empties the answer and its counts, once it is stored. The caller holds mu.
func (l *live) clearLocked() {
	l.text.Reset()
	l.reasoning.Reset()
	l.reasoningFrom, l.reasoningTo = time.Time{}, time.Time{}
	l.tokens, l.uncounted, l.marks = tokenCount{}, false, nil
}

// partialLocked is the answer so far. The caller holds mu.
func (l *live) partialLocked() event.MessagePartial {
	return event.MessagePartial{Text: l.text.String(), Reasoning: l.reasoning.String(), N: l.n,
		AnswerTokens: l.tokens.answer, ThinkingTokens: l.tokens.thinking}
}

// cutLoopLocked checks the text of kind for a loop, every loopEvery bytes. On a loop it cuts the text at loopCut,
// replaces the waiting text with a message.partial of the answer so far (a client drops the deltas it already holds
// by n) and ends the call through onLoop. The caller holds mu.
func (l *live) cutLoopLocked(kind provider.PartKind) bool {
	b, checked, name := &l.text, &l.textChecked, "text"
	if kind == provider.PartReasoning {
		b, checked, name = &l.reasoning, &l.reasoningChecked, "reasoning"
	}
	if b.Len()-*checked < loopEvery {
		return false
	}
	*checked = b.Len()
	cut, ok := loopCut(b.String())
	if !ok {
		return false
	}
	kept := b.String()[:cut]
	b.Reset()
	b.WriteString(kept)
	*checked = b.Len()
	l.uncountLocked(kind, cut)
	l.pending.Reset()
	if l.stopTimer != nil {
		l.stopTimer()
		l.stopTimer = nil
	}
	l.n++
	l.log.Publish(l.stream, l.partialLocked())
	l.looped = name
	if l.onLoop != nil {
		l.onLoop()
	}
	return true
}

// watch starts a call: a loop found in it calls cancel, and the server counts from 1 again.
func (l *live) watch(cancel func()) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.looped, l.onLoop = "", cancel
	l.callTokens, l.callThought, l.callHasText = 0, false, false
}

// loop is the kind of text that looped in the last call, "" = none.
func (l *live) loop() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.looped
}

// answer is the text so far, without the reasoning.
func (l *live) answer() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.String()
}

func (l *live) flush() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.flushLocked()
}

// close drops the waiting text without publishing it: the run has finished, and no delta may follow that.
func (l *live) close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.stopTimer != nil {
		l.stopTimer()
		l.stopTimer = nil
	}
	l.pending.Reset()
	l.closed = true
}

// reasoningMs is how long the model thought for the answer so far.
func (l *live) reasoningMs() int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.reasoningFrom.IsZero() {
		return 0
	}
	return l.reasoningTo.Sub(l.reasoningFrom).Milliseconds()
}

func (l *live) hasText() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.Len() > 0
}

// parts is the answer so far, reasoning first, as message.completed stores it.
func (l *live) parts() []event.MessagePart {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := []event.MessagePart{}
	if l.reasoning.Len() > 0 {
		out = append(out, event.MessagePart{Kind: "reasoning", Text: l.reasoning.String()})
	}
	if l.text.Len() > 0 {
		out = append(out, event.MessagePart{Kind: "text", Text: l.text.String()})
	}
	return out
}
