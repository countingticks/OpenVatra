-- Where an attached file is on the user's disk (SPEC-audit.md, slice 27b): its final path, and the size and SHA-256 it
-- had when it was attached. No row: the place isn't known.
CREATE TABLE attachment_sources (
  attachment_id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
  path          TEXT NOT NULL,
  size          INTEGER NOT NULL,
  sha256        TEXT NOT NULL
) STRICT;
