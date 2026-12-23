package run

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/store"
)

// Linker finds an answer's links; *rag.Index implements it.
type Linker interface {
	Link(ctx context.Context, docs []rag.Doc, question, answer string) ([]rag.Link, error)
}

var _ Linker = (*rag.Index)(nil)

// linkJob is a stored answer to match with the files its prompt held.
type linkJob struct {
	runID, chatID string
	question      int64 // the message it answers; 0 = none
	seq           int64 // the answer's message
	text          string
	files         []string // attachment ids
}

// linkQueue is the answers waiting to be matched. One goroutine takes them in order; it runs only while there are any.
type linkQueue struct {
	ctx    context.Context // ended by close
	cancel context.CancelFunc

	// mu is taken last, also under Engine.mu, and never held while taking another lock.
	mu   sync.Mutex
	jobs []linkJob
	done chan struct{} // closed when the goroutine has ended; nil = none is running
}

// next takes the first answer; false ends the goroutine.
func (q *linkQueue) next() (linkJob, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	if len(q.jobs) == 0 {
		q.done = nil
		return linkJob{}, false
	}
	j := q.jobs[0]
	q.jobs = q.jobs[1:]
	return j, true
}

// close drops what is queued, now and later, and returns what to wait for; nil = nothing.
func (q *linkQueue) close() chan struct{} {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.cancel()
	q.jobs = nil
	return q.done
}

// queueLinks has the answer stored at seq matched with files, the ones its prompt held. st is the run before that
// answer. It never waits, and the caller may hold mu.
func (e *Engine) queueLinks(st State, seq int64, text string, files []string) {
	if e.c.Links == nil || e.c.Files == nil || len(files) == 0 || strings.TrimSpace(text) == "" {
		return
	}
	q := &e.links
	q.mu.Lock()
	defer q.mu.Unlock()
	if q.ctx.Err() != nil {
		return
	}
	j := linkJob{runID: st.ID, chatID: st.ChatID, seq: seq, text: text, files: files}
	if len(st.Inbox) > 0 && st.Inbox[0].Kind == InputItem {
		j.question = st.Inbox[0].Seq // not the run's last input: another may have come during the answer
	}
	q.jobs = append(q.jobs, j)
	if q.done == nil {
		q.done = make(chan struct{})
		go e.linkAnswers(q.done)
	}
}

func (e *Engine) linkAnswers(done chan struct{}) {
	defer close(done)
	for {
		j, ok := e.links.next()
		if !ok {
			return
		}
		e.linkAnswer(e.links.ctx, j)
	}
}

// linkAnswer matches one answer and stores its links.
func (e *Engine) linkAnswer(ctx context.Context, j linkJob) {
	started := time.Now()
	var docs []rag.Doc
	for _, id := range j.files {
		text, err := e.c.Files.Text(ctx, id)
		if errors.Is(err, attachments.ErrNotFound) {
			continue
		}
		if err != nil {
			if ctx.Err() == nil {
				e.log.Warn("answer not matched with its files", "run", j.runID, "chat", j.chatID, "err", err)
			}
			return
		}
		docs = append(docs, rag.Doc{ID: id, Text: text})
	}
	var found []rag.Link
	if len(docs) > 0 {
		question, err := e.questionOf(ctx, j)
		if err != nil && ctx.Err() == nil {
			e.log.Warn("answer matched without its question", "run", j.runID, "chat", j.chatID, "err", err)
		}
		if found, err = e.c.Links.Link(ctx, docs, question, j.text); err != nil {
			return // only ctx ends it: the engine is closing
		}
	}
	links := make([]event.AnswerLink, len(found))
	for i, l := range found {
		links[i] = event.AnswerLink{From: l.From, To: l.To, AttachmentID: l.DocID, Page: l.Page, At: l.At, Len: l.Len, Text: l.Text}
	}
	wrote, err := e.writeLinks(j, links)
	if err != nil {
		e.log.Error("answer links not stored", "run", j.runID, "chat", j.chatID, "err", err)
	}
	if wrote {
		e.log.Info("answer matched with its files", "run", j.runID, "chat", j.chatID, "files", len(docs), "links", len(links),
			"ms", time.Since(started).Milliseconds())
	}
}

// questionOf is the text of the message that an answer answers, "" when there is none. It is never logged.
func (e *Engine) questionOf(ctx context.Context, j linkJob) (string, error) {
	msgs, _, _, err := e.c.Views.Transcript(ctx, j.chatID)
	if err != nil {
		return "", ignoreNotFound(err)
	}
	for _, m := range msgs {
		if m.Seq == j.question && m.Role == "user" {
			msg, err := message(m)
			return textOf(msg.Parts), err
		}
	}
	return "", nil
}

// writeLinks appends the links unless the engine closed, or the chat or the answer went away, during the matching; it
// reports whether it did.
func (e *Engine) writeLinks(j linkJob, links []event.AnswerLink) (bool, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.closed {
		return false, nil
	}
	ctx := context.Background() // Close waits for mu, so what is started here still lands
	if _, err := e.chatLocked(ctx, j.chatID); err != nil {
		return false, ignoreNotFound(err)
	}
	msgs, _, _, err := e.c.Views.Transcript(ctx, j.chatID)
	if err != nil {
		return false, ignoreNotFound(err)
	}
	for _, m := range msgs {
		if m.Seq != j.seq {
			continue
		}
		if m.Retracted {
			return false, nil
		}
		_, err := e.c.Log.Append(ctx, "run:"+j.runID, event.AnswerLinked{ChatID: j.chatID, Seq: j.seq, Links: links})
		return err == nil, err
	}
	return false, nil
}

func ignoreNotFound(err error) error {
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	return err
}
