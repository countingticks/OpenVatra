package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/countingticks/openvatra/core/internal/event"
)

// ProjectRow is one row of the projects view. CreatedAt is Unix ms.
type ProjectRow struct {
	ID, Name, Instructions string
	CreatedAt, LastSeq     int64
}

// ErrProjectExists is a name another project has, whatever its case.
var ErrProjectExists = errors.New("a project with that name exists")

const projectColumns = `id, name, instructions, created_at, last_seq`

func scanProject(r rowScanner) (ProjectRow, error) {
	var p ProjectRow
	err := r.Scan(&p.ID, &p.Name, &p.Instructions, &p.CreatedAt, &p.LastSeq)
	return p, err
}

// projectKey is what makes two names the same: the name in lower case, in any alphabet.
func projectKey(name string) string { return strings.ToLower(name) }

// Projects lists the projects, newest first, with the log position.
func (s *Store) Projects(ctx context.Context) (rows []ProjectRow, seq int64, err error) {
	seq, err = s.readAtHead(ctx, func(tx *sql.Tx) error {
		rows, err = queryAll(ctx, tx, scanProject, `SELECT `+projectColumns+` FROM projects
			ORDER BY created_at DESC, rowid DESC`)
		return err
	})
	if err != nil {
		return nil, 0, fmt.Errorf("projects: %w", err)
	}
	return rows, seq, nil
}

// Project returns one project, or ErrNotFound.
func (s *Store) Project(ctx context.Context, id string) (ProjectRow, int64, error) {
	var p ProjectRow
	seq, err := s.readAtHead(ctx, func(tx *sql.Tx) (err error) {
		p, err = scanProject(tx.QueryRowContext(ctx, `SELECT `+projectColumns+` FROM projects WHERE id = ?`, id))
		return notFound(err)
	})
	return p, seq, err
}

// ProjectNamed is the id of the project with that name whatever its case; "" = none.
func (s *Store) ProjectNamed(ctx context.Context, name string) (string, error) {
	var id string
	err := s.reader().QueryRowContext(ctx, `SELECT id FROM projects WHERE name_key = ?`, projectKey(name)).Scan(&id)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return "", fmt.Errorf("project named: %w", err)
	}
	return id, nil
}

// ProjectChats is the ids of a project's chats, those without a message included.
func (s *Store) ProjectChats(ctx context.Context, id string) ([]string, error) {
	ids, err := projectChats(ctx, s.reader(), id)
	if err != nil {
		return nil, fmt.Errorf("project chats: %w", err)
	}
	return ids, nil
}

func projectChats(ctx context.Context, q querier, id string) ([]string, error) {
	return queryAll(ctx, q, func(r rowScanner) (string, error) {
		var chatID string
		err := r.Scan(&chatID)
		return chatID, err
	}, `SELECT id FROM chats WHERE project_id = ? ORDER BY rowid`, id)
}

// applyProjectEvent keeps the projects table in step with one project's stream. A name another project has breaks
// the table's UNIQUE, which fails the append.
func applyProjectEvent(tx *sql.Tx, id string, e event.Event) error {
	switch e.Type {
	case "project.created":
		p, err := decode[event.ProjectCreated](e)
		if err != nil {
			return err
		}
		_, err = tx.Exec(`INSERT INTO projects (id, name, name_key, created_at, last_seq) VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (id) DO NOTHING`, id, p.Name, projectKey(p.Name), e.Time, e.Seq)
		return err
	case "project.updated":
		p, err := decode[event.ProjectUpdated](e)
		if err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE projects SET name = ?, name_key = ?, instructions = ?, last_seq = ? WHERE id = ?`,
			p.Name, projectKey(p.Name), p.Instructions, e.Seq, id)
		return err
	}
	return nil
}
