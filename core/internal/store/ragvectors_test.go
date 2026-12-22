package store

import (
	"errors"
	"reflect"
	"testing"
)

func ragRows(ords ...int) []RagVector {
	var out []RagVector
	for _, ord := range ords {
		out = append(out, RagVector{Ord: ord, Vector: []float32{float32(ord), 0.25, -1.5}})
	}
	return out
}

func wantRagVectors(t *testing.T, s *Store, docID, model string, split int, want []RagVector) {
	t.Helper()
	if got := must(s.RagVectors(ctx, docID, model, split)); !reflect.DeepEqual(got, want) {
		t.Fatalf("vectors of %s (%s, split %d) = %v, want %v", docID, model, split, got, want)
	}
}

func TestRagVectorsComeBackByOrd(t *testing.T) {
	s := newStore(t)
	must(0, s.InsertAttachment(ctx, attachmentFixture("a", "", 1000)))
	wantRagVectors(t, s, "a", "m1", 1, nil)

	must(0, s.PutRagVectors(ctx, "a", "m1", 1, []RagVector{
		{Ord: 2, Vector: []float32{0.1, -3e-20}}, {Ord: 0, Vector: []float32{1, 2}}, {Ord: 1}}))
	wantRagVectors(t, s, "a", "m1", 1, []RagVector{
		{Ord: 0, Vector: []float32{1, 2}}, {Ord: 1, Vector: []float32{}}, {Ord: 2, Vector: []float32{0.1, -3e-20}}})
}

func TestDeletingAnAttachmentRemovesItsRagVectors(t *testing.T) {
	for _, c := range []struct {
		name   string
		delete func(*Store) error
	}{
		{"DeleteAttachments", func(s *Store) error { return s.DeleteAttachments(ctx, []string{"gone"}) }},
		{"DeleteUnclaimedAttachment", func(s *Store) error {
			_, err := s.DeleteUnclaimedAttachment(ctx, "gone")
			return err
		}},
		{"TakeUnclaimedAttachments", func(s *Store) error {
			_, err := s.TakeUnclaimedAttachments(ctx, 2000)
			return err
		}},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newStore(t)
			must(0, s.InsertAttachment(ctx, attachmentFixture("gone", "", 1000)))
			must(0, s.InsertAttachment(ctx, attachmentFixture("kept", "", 3000)))
			for _, id := range []string{"gone", "kept"} {
				must(0, s.PutRagVectors(ctx, id, "m1", 1, ragRows(0, 1)))
			}
			must(0, c.delete(s))
			wantRagVectors(t, s, "gone", "m1", 1, nil)
			wantRagVectors(t, s, "kept", "m1", 1, ragRows(0, 1))
		})
	}
}

func TestPutRagVectorsKeepsOneModelAndSplit(t *testing.T) {
	s := newStore(t)
	must(0, s.InsertAttachment(ctx, attachmentFixture("a", "", 1000)))
	must(0, s.PutRagVectors(ctx, "a", "m1", 1, ragRows(0, 1)))
	must(0, s.PutRagVectors(ctx, "a", "m1", 1, ragRows(2)))
	wantRagVectors(t, s, "a", "m1", 1, ragRows(0, 1, 2))

	must(0, s.PutRagVectors(ctx, "a", "m2", 1, ragRows(0)))
	wantRagVectors(t, s, "a", "m1", 1, nil)
	wantRagVectors(t, s, "a", "m2", 1, ragRows(0))

	must(0, s.PutRagVectors(ctx, "a", "m2", 2, ragRows(1)))
	wantRagVectors(t, s, "a", "m2", 1, nil)
	wantRagVectors(t, s, "a", "m2", 2, ragRows(1))
}

func TestPutRagVectorsOfAnUnknownAttachment(t *testing.T) {
	s := newStore(t)
	if err := s.PutRagVectors(ctx, "nope", "m1", 1, ragRows(0)); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	wantRagVectors(t, s, "nope", "m1", 1, nil)
}

func TestCopyRagVectors(t *testing.T) {
	s := newStore(t)
	must(0, s.InsertAttachment(ctx, attachmentFixture("old", "", 1000)))
	must(0, s.InsertAttachment(ctx, attachmentFixture("new", "chat-1", 2000)))
	must(0, s.PutRagVectors(ctx, "old", "m1", 1, ragRows(0, 1)))

	must(0, s.CopyRagVectors(ctx, map[string]string{"old": "new"}))
	wantRagVectors(t, s, "new", "m1", 1, ragRows(0, 1))
	wantRagVectors(t, s, "old", "m1", 1, ragRows(0, 1))
}
