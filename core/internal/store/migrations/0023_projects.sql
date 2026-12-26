-- Projects (SPEC-audit.md, slice 31): groups of chats with shared instructions. A view of the event log, like chats.
CREATE TABLE projects (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  name_key     TEXT NOT NULL UNIQUE,   -- the name in lower case, folded in Go: NOCASE knows ASCII only
  instructions TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL,       -- Unix ms
  last_seq     INTEGER NOT NULL
) STRICT;
ALTER TABLE chats ADD COLUMN project_id TEXT REFERENCES projects (id) ON DELETE SET NULL;
CREATE INDEX chats_project ON chats (project_id);
ALTER TABLE attachments ADD COLUMN project_id TEXT;   -- the project it belongs to; NULL = a chat's or pending
CREATE INDEX attachments_project ON attachments (project_id);
