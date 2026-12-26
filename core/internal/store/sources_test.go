package store

import (
	"errors"
	"os"
	"testing"
)

func TestPutSourceStoresAndReplaces(t *testing.T) {
	s := newStore(t)
	must(0, s.InsertAttachment(ctx, attachmentFixture("a", "", 1000)))
	if _, err := s.Source(ctx, "a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("before = %v", err)
	}
	for _, want := range []SourceRow{
		{AttachmentID: "a", Path: `C:\docs\a.pdf`, Size: 12, SHA256: "aa"},
		{AttachmentID: "a", Path: `D:\b.pdf`, Size: 13, SHA256: "bb"},
	} {
		must(0, s.PutSource(ctx, want))
		if got := must(s.Source(ctx, "a")); got != want {
			t.Fatalf("source = %+v, want %+v", got, want)
		}
	}
	if err := s.PutSource(ctx, SourceRow{AttachmentID: "gone", Path: `C:\x`}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("source of no attachment = %v", err)
	}
}

func TestDeletingAnAttachmentDeletesItsSource(t *testing.T) {
	s := newStore(t)
	for _, id := range []string{"gone", "kept"} {
		must(0, s.InsertAttachment(ctx, attachmentFixture(id, "", 1000)))
		must(0, s.PutSource(ctx, SourceRow{AttachmentID: id, Path: `C:\docs\a.pdf`, Size: 12, SHA256: "aa"}))
	}
	must(0, s.DeleteAttachments(ctx, []string{"gone"}))
	if _, err := s.Source(ctx, "gone"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("gone = %v", err)
	}
	must(s.Source(ctx, "kept"))
}

func TestPutSourceOnAReadOnlyStoreIsRefused(t *testing.T) {
	row := SourceRow{AttachmentID: "a", Path: `C:\docs\a.pdf`, Size: 12, SHA256: "aa"}
	s := readOnlyConfigStore(t, func(s *Store) {
		for _, q := range []string{string(must(os.ReadFile("migrations/0014_attachments.sql"))),
			"ALTER TABLE attachments ADD COLUMN claimed_at INTEGER",
			"ALTER TABLE attachments ADD COLUMN project_id TEXT",
			string(must(os.ReadFile("migrations/0021_attachment_sources.sql")))} {
			if _, err := s.writer().Exec(q); err != nil {
				t.Fatal(err)
			}
		}
		must(0, s.InsertAttachment(ctx, attachmentFixture("a", "", 1000)))
		must(0, s.PutSource(ctx, row))
	})
	other := row
	other.Path = `C:\other.pdf`
	if err := s.PutSource(ctx, other); !errors.Is(err, ErrReadOnly) {
		t.Fatalf("put = %v", err)
	}
	if got := must(s.Source(ctx, "a")); got != row {
		t.Fatalf("source = %+v", got)
	}
}
