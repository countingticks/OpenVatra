package store

import (
	"context"
	"database/sql"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
)

// RagVector is one passage's vector; an empty one means the model refused the passage.
type RagVector struct {
	Ord    int
	Vector []float32
}

// RagVectors is a file's vectors by ord; none is not an error.
func (s *Store) RagVectors(ctx context.Context, docID, model string, split int) ([]RagVector, error) {
	rows, err := s.reader().QueryContext(ctx, `SELECT ord, vector FROM rag_vectors
		WHERE doc_id = ? AND model = ? AND split = ? ORDER BY ord`, docID, model, split)
	if err != nil {
		return nil, fmt.Errorf("rag vectors: %w", err)
	}
	defer rows.Close()
	var out []RagVector
	for rows.Next() {
		var ord int
		var blob []byte
		if err := rows.Scan(&ord, &blob); err != nil {
			return nil, fmt.Errorf("rag vectors: %w", err)
		}
		vector, err := decodeVector(blob)
		if err != nil {
			return nil, fmt.Errorf("rag vectors: passage %d: %w", ord, err)
		}
		out = append(out, RagVector{Ord: ord, Vector: vector})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("rag vectors: %w", err)
	}
	return out, nil
}

// PutRagVectors adds or replaces rows and drops the file's rows of any other model or split, in one transaction.
// ErrNotFound when the attachment is gone.
func (s *Store) PutRagVectors(ctx context.Context, docID, model string, split int, rows []RagVector) error {
	if s.readOnly != nil {
		return ErrReadOnly
	}
	tx, err := s.writer().BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("put rag vectors: %w", err)
	}
	defer tx.Rollback()
	var one int
	err = tx.QueryRowContext(ctx, `SELECT 1 FROM attachments WHERE id = ?`, docID).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("put rag vectors: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM rag_vectors WHERE doc_id = ? AND (model <> ? OR split <> ?)`,
		docID, model, split); err != nil {
		return fmt.Errorf("put rag vectors: %w", err)
	}
	for _, r := range rows {
		if _, err := tx.ExecContext(ctx, `INSERT INTO rag_vectors (doc_id, model, split, ord, vector)
			VALUES (?, ?, ?, ?, ?)
			ON CONFLICT (doc_id, model, split, ord) DO UPDATE SET vector = excluded.vector`,
			docID, model, split, r.Ord, encodeVector(r.Vector)); err != nil {
			return fmt.Errorf("put rag vectors: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("put rag vectors: %w", err)
	}
	return nil
}

// CopyRagVectors copies every row of each old id to its new id, in one transaction.
func (s *Store) CopyRagVectors(ctx context.Context, ids map[string]string) error {
	if s.readOnly != nil {
		return ErrReadOnly
	}
	if len(ids) == 0 {
		return nil
	}
	tx, err := s.writer().BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("copy rag vectors: %w", err)
	}
	defer tx.Rollback()
	for from, to := range ids {
		if _, err := tx.ExecContext(ctx, `INSERT INTO rag_vectors (doc_id, model, split, ord, vector)
			SELECT ?, model, split, ord, vector FROM rag_vectors WHERE doc_id = ?`, to, from); err != nil {
			return fmt.Errorf("copy rag vectors: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("copy rag vectors: %w", err)
	}
	return nil
}

// encodeVector never returns nil, which SQLite would store as NULL.
func encodeVector(v []float32) []byte {
	out := make([]byte, 0, 4*len(v))
	for _, f := range v {
		out = binary.LittleEndian.AppendUint32(out, math.Float32bits(f))
	}
	return out
}

func decodeVector(b []byte) ([]float32, error) {
	if len(b)%4 != 0 {
		return nil, fmt.Errorf("a vector of %d bytes", len(b))
	}
	out := make([]float32, len(b)/4)
	for i := range out {
		out[i] = math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:]))
	}
	return out, nil
}
