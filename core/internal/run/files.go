package run

import (
	"context"
	"errors"
	"fmt"
	"path"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/countingticks/openvatra/core/internal/attachments"
	"github.com/countingticks/openvatra/core/internal/budget"
	"github.com/countingticks/openvatra/core/internal/event"
	"github.com/countingticks/openvatra/core/internal/passages"
	"github.com/countingticks/openvatra/core/internal/rag"
	"github.com/countingticks/openvatra/core/internal/sched"
)

// minQueryTerms is how many different terms a message needs to be searched for on its own words alone.
const minQueryTerms = 3

const (
	// minStem is how many characters a file's name needs before its extension for a message to name the file without it.
	minStem = 4
	// maxNameTokens is the most the names of a project's files may cost in the system prompt (decision 309).
	maxNameTokens = 500
)

// defaultIndexWait is Config.IndexWait when it is 0.
const defaultIndexWait = 30 * time.Second

// FileIndex ranks the passages of attached files by meaning too; *rag.Index implements it.
type FileIndex interface {
	Pending(ctx context.Context, docs []rag.Doc) bool
	Wait(ctx context.Context, docs []rag.Doc)
	Rank(ctx context.Context, docs []rag.Doc, query string) []rag.Passage
	RankRelated(ctx context.Context, docs []rag.Doc, query string) []rag.Passage
}

var _ FileIndex = (*rag.Index)(nil)

// searchFiles ranks the passages of the files in searches into in.Passages, and returns those files' ids and the
// lease the caller holds from then on: a new one when it waited for the index. left is how long the step may still
// wait for it. An error ends the run; the lease is then the one given, which may already be released.
func (e *Engine) searchFiles(w *worker, lease sched.Lease, st State, in *budget.Input, win budget.Window,
	left *time.Duration) ([]string, sched.Lease, error) {
	docs, err := e.searchedDocs(w.ctx, *in, win)
	if err != nil {
		return nil, lease, err
	}
	if len(docs) == 0 || e.c.Index == nil {
		in.Passages = rag.Rank(docs, fileQuery(*in))
	} else {
		if e.c.Index.Pending(w.ctx, docs) && *left > 0 {
			held, err := e.waitForIndex(w, lease, st, docs, left)
			if err != nil {
				return nil, lease, err
			}
			lease = held
		}
		in.Passages = e.c.Index.Rank(w.ctx, docs, fileQuery(*in))
		if err := w.ctx.Err(); err != nil { // stopped while the question was embedded
			return nil, lease, err
		}
	}
	var ids []string
	for _, d := range docs {
		ids = append(ids, d.ID)
	}
	return ids, lease, nil
}

// searchProject ranks the passages of the project's files into in.Project, and says in in.ProjectNamed which of the
// files the last message names. It never waits for their index: the passages without a vector are found by their words
// (decision 308). It reads the files anew, so one added during the run counts from the next input.
func (e *Engine) searchProject(w *worker, in *budget.Input) error {
	if w.project.ID == "" || e.c.Files == nil {
		return nil
	}
	files, err := e.c.Files.ProjectFiles(w.ctx, w.project.ID)
	if err != nil {
		return err
	}
	said := ""
	if n := len(in.Messages); n > 0 {
		said = strings.ToLower(ownWords(in.Messages[n-1].Parts))
	}
	var docs []rag.Doc
	for _, f := range files {
		text, err := e.c.Files.Text(w.ctx, f.ID)
		if errors.Is(err, attachments.ErrNotFound) {
			continue
		}
		if err != nil {
			return err
		}
		docs = append(docs, rag.Doc{ID: f.ID, Name: f.Name, Text: text})
		if names(said, f.Name) {
			in.ProjectNamed = append(in.ProjectNamed, f.ID)
		}
	}
	if len(docs) == 0 {
		return nil
	}
	if e.c.Index == nil {
		in.Project = rag.RankRelated(docs, fileQuery(*in))
		return nil
	}
	e.c.Index.Pending(w.ctx, docs) // reads the stored vectors in, and queues what is missing: a restart forgets the queue
	in.Project = e.c.Index.RankRelated(w.ctx, docs, fileQuery(*in))
	return w.ctx.Err() // stopped while the question was embedded
}

// names reports whether said, a message in lower case, holds the file's name, or the name without its extension.
func names(said, file string) bool {
	file = strings.ToLower(file)
	stem := strings.TrimSuffix(file, path.Ext(file))
	return startsWord(said, file) || utf8.RuneCountInString(stem) >= minStem && startsWord(said, stem)
}

// startsWord reports whether name is in said at the start of a word: "important" doesn't name port.pdf, and "raportul",
// with its ending, names raport.pdf.
func startsWord(said, name string) bool {
	for at := 0; ; {
		i := strings.Index(said[at:], name)
		if i < 0 {
			return false
		}
		before, _ := utf8.DecodeLastRuneInString(said[:at+i])
		if at+i == 0 || !unicode.IsLetter(before) && !unicode.IsDigit(before) {
			return true
		}
		_, size := utf8.DecodeRuneInString(name)
		at += i + size
	}
}

// projectFilesText goes before the names. Without its middle part a model answers "How do I cook rice?" with "the files
// don't say".
const projectFilesText = "# Files of this project\n" +
	"The parts of these files that match a message are given with it. Answer a message that isn't about them as usual, " +
	"from what you know. When it is about them and no part is given, say that you didn't find it in the files. Files: "

// projectNames tells the model which files the project has, "" for none.
func projectNames(files []event.Attachment) string {
	if len(files) == 0 {
		return ""
	}
	var listed []string
	used := 0
	for _, f := range files {
		if used += budget.EstimateTokens(f.Name + ", "); used > maxNameTokens {
			break
		}
		listed = append(listed, f.Name)
	}
	text := projectFilesText + strings.Join(listed, ", ")
	if left := len(files) - len(listed); left > 0 {
		text += fmt.Sprintf(" and %d more", left)
	}
	return text
}

// waitForIndex waits for the index of docs, for at most left, which it lowers by the time taken. As in webSearch, the
// lease is released meanwhile so another chat can use the model, and the one returned is new. On an error no lease is
// held.
func (e *Engine) waitForIndex(w *worker, lease sched.Lease, st State, docs []rag.Doc, left *time.Duration) (sched.Lease, error) {
	lease.Release()
	started := time.Now()
	ctx, cancel := context.WithTimeout(w.ctx, *left)
	e.c.Index.Wait(ctx, docs)
	cancel()
	waited := time.Since(started)
	*left -= waited
	if err := w.ctx.Err(); err != nil {
		return nil, err
	}
	e.log.Info("run waited for the file index", "run", st.ID, "chat", st.ChatID, "ms", waited.Milliseconds())
	return e.c.Sched.Acquire(w.ctx, sched.Request{RunID: st.ID, Model: st.Model, Class: sched.Interactive, Why: waitWhy})
}

// searchedDocs is the text of the files a question to in searches: every text file of the chat's sent messages
// that is not whole in the prompt, in conversation order.
func (e *Engine) searchedDocs(ctx context.Context, in budget.Input, win budget.Window) ([]rag.Doc, error) {
	msgs := budget.MarkSearched(in, win)
	done := map[string]bool{} // files whole in the prompt or already taken
	for _, m := range msgs {
		for _, f := range m.Files {
			if sentUser(m) && !f.Gone && !f.Searched {
				done[f.ID] = true
			}
		}
	}
	var docs []rag.Doc
	for _, m := range in.Earlier {
		if !sentUser(m) || e.c.Files == nil {
			continue
		}
		for _, a := range event.AttachmentsOf(m.Parts) {
			if a.Kind != "text" || done[a.ID] {
				continue
			}
			text, err := e.c.Files.Text(ctx, a.ID)
			if errors.Is(err, attachments.ErrNotFound) {
				continue
			}
			if err != nil {
				return nil, err
			}
			done[a.ID] = true
			docs = append(docs, rag.Doc{ID: a.ID, Name: a.Name, Text: text})
		}
	}
	for _, m := range msgs {
		for _, f := range m.Files {
			if sentUser(m) && f.Searched && !done[f.ID] {
				done[f.ID] = true
				docs = append(docs, rag.Doc{ID: f.ID, Name: f.Name, Text: f.Text})
			}
		}
	}
	return docs, nil
}

// fileQuery is what the files are searched for: the last message's words, with the previous user message's in
// front when it has fewer than 3 different terms ("and the warranty?").
func fileQuery(in budget.Input) string {
	if len(in.Messages) == 0 {
		return ""
	}
	before, last := in.Messages[:len(in.Messages)-1], in.Messages[len(in.Messages)-1]
	words := ownWords(last.Parts)
	terms := map[string]bool{}
	for _, t := range passages.Terms(words) {
		terms[t] = true
	}
	if len(terms) >= minQueryTerms {
		return words
	}
	for _, msgs := range [][]budget.Message{before, in.Earlier} {
		for _, m := range slices.Backward(msgs) {
			if sentUser(m) {
				return ownWords(m.Parts) + " " + words
			}
		}
	}
	return words
}

// sentUser reports whether m is a user message the model reads.
func sentUser(m budget.Message) bool {
	return m.Role == "user" && !m.Retracted && !m.Failed
}

// ownWords is a user message's quotes, replies and what the user said (InputWords), joined by spaces.
func ownWords(parts []event.MessagePart) string {
	var words []string
	for _, q := range event.QuotesOf(parts) {
		words = append(words, q.Text)
		if strings.TrimSpace(q.Reply) != "" {
			words = append(words, q.Reply)
		}
	}
	if t := event.InputWords(parts); t != "" {
		words = append(words, t)
	}
	return strings.Join(words, " ")
}
