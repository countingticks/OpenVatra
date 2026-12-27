-- What a model's own tokenizer counted for a chat (SPEC-context-window.md, slice 2): a cache, so a missing row is
-- counted again. The key is what was counted, as its kind in one byte and its SHA-256, never the text. The file is the
-- model's, so another file under the same name counts anew.
CREATE TABLE token_counts (
  chat_id    TEXT    NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  model_id   TEXT    NOT NULL,
  file_bytes INTEGER NOT NULL,
  file_mtime INTEGER NOT NULL, -- Unix nanoseconds
  key        BLOB    NOT NULL,
  tokens     INTEGER NOT NULL,
  PRIMARY KEY (chat_id, model_id, file_bytes, file_mtime, key)
) STRICT, WITHOUT ROWID;
