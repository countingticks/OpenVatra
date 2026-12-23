package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

// SourceRow is where an attached file is on disk, and what it was when it was attached.
type SourceRow struct {
	AttachmentID, Path string
	Size               int64
	SHA256             string // lower-case hex
}

// PutSource stores r in place of an earlier row of the attachment; no such attachment → ErrNotFound.
func (s *Store) PutSource(ctx context.Context, r SourceRow) error {
	if s.readOnly != nil {
		return ErrReadOnly
	}
	_, err := s.writer().ExecContext(ctx, `INSERT INTO attachment_sources (attachment_id, path, size, sha256)
		VALUES (?, ?, ?, ?)
		ON CONFLICT (attachment_id) DO UPDATE SET path = excluded.path, size = excluded.size, sha256 = excluded.sha256`,
		r.AttachmentID, r.Path, r.Size, r.SHA256)
	var refused *sqlite.Error
	if errors.As(err, &refused) && refused.Code() == sqlite3.SQLITE_CONSTRAINT_FOREIGNKEY {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("put source: %w", err)
	}
	return nil
}

// Source returns the attachment's row, or ErrNotFound.
func (s *Store) Source(ctx context.Context, attachmentID string) (SourceRow, error) {
	r := SourceRow{AttachmentID: attachmentID}
	err := s.reader().QueryRowContext(ctx, `SELECT path, size, sha256 FROM attachment_sources WHERE attachment_id = ?`,
		attachmentID).Scan(&r.Path, &r.Size, &r.SHA256)
	if errors.Is(err, sql.ErrNoRows) {
		return SourceRow{}, ErrNotFound
	}
	if err != nil {
		return SourceRow{}, fmt.Errorf("source: %w", err)
	}
	return r, nil
}
