package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
)

// CountKey says what was counted: a kind, then the SHA-256 of the thing. Never the thing itself.
type CountKey [33]byte

// The kinds of a CountKey, its first byte.
const (
	CountText    = 1 // a text by itself
	CountImage   = 2 // an image in a prompt
	CountRequest = 3 // a whole prompt but its system text
)

// TokenFile is the model file that counted.
type TokenFile struct {
	Model          string
	Bytes, ModTime int64 // on disk; ModTime in Unix nanoseconds
}

// TokenCounts is what f counted of keys in the chat; a key without a count is missing.
func (s *Store) TokenCounts(ctx context.Context, chatID string, f TokenFile, keys []CountKey) (map[CountKey]int, error) {
	counts := make(map[CountKey]int, len(keys))
	if len(keys) == 0 {
		return counts, nil
	}
	// One parameter for all keys: SQLite limits how many a statement has.
	wanted := make([]string, len(keys))
	for i, k := range keys {
		wanted[i] = hex.EncodeToString(k[:])
	}
	list, err := json.Marshal(wanted)
	if err != nil {
		return nil, fmt.Errorf("token counts: %w", err)
	}
	rows, err := s.reader().QueryContext(ctx, `SELECT key, tokens FROM token_counts
		WHERE chat_id = ? AND model_id = ? AND file_bytes = ? AND file_mtime = ?
		AND key IN (SELECT unhex(value) FROM json_each(?))`, chatID, f.Model, f.Bytes, f.ModTime, string(list))
	if err != nil {
		return nil, fmt.Errorf("token counts: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var key []byte
		var tokens int
		if err := rows.Scan(&key, &tokens); err != nil {
			return nil, fmt.Errorf("token counts: %w", err)
		}
		counts[CountKey(key)] = tokens
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("token counts: %w", err)
	}
	return counts, nil
}

// PutTokenCounts adds or replaces counts in one transaction. It drops what another file of the same model counted in
// the chat and, when it writes a CountRequest, the chat's earlier ones of the model: only the newest prompt is asked
// for again. ErrNotFound when the chat is gone.
func (s *Store) PutTokenCounts(ctx context.Context, chatID string, f TokenFile, counts map[CountKey]int) error {
	if s.readOnly != nil {
		return ErrReadOnly
	}
	if len(counts) == 0 {
		return nil
	}
	tx, err := s.writer().BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("put token counts: %w", err)
	}
	defer tx.Rollback()
	var one int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM chats WHERE id = ?`, chatID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("put token counts: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM token_counts
		WHERE chat_id = ? AND model_id = ? AND (file_bytes <> ? OR file_mtime <> ?)`,
		chatID, f.Model, f.Bytes, f.ModTime); err != nil {
		return fmt.Errorf("put token counts: %w", err)
	}
	for k := range counts {
		if k[0] != CountRequest {
			continue
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM token_counts
			WHERE chat_id = ? AND model_id = ? AND substr(key, 1, 1) = ?`,
			chatID, f.Model, []byte{CountRequest}); err != nil {
			return fmt.Errorf("put token counts: %w", err)
		}
		break
	}
	for k, tokens := range counts {
		if _, err := tx.ExecContext(ctx, `INSERT INTO token_counts (chat_id, model_id, file_bytes, file_mtime, key, tokens)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT (chat_id, model_id, file_bytes, file_mtime, key) DO UPDATE SET tokens = excluded.tokens`,
			chatID, f.Model, f.Bytes, f.ModTime, k[:], tokens); err != nil {
			return fmt.Errorf("put token counts: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("put token counts: %w", err)
	}
	return nil
}
