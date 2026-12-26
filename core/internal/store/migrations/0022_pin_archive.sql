-- When a chat was pinned or archived (SPEC-audit.md, slice 30), Unix ms. NULL: it isn't; never both set.
ALTER TABLE chats ADD COLUMN pinned_at INTEGER;
ALTER TABLE chats ADD COLUMN archived_at INTEGER;
