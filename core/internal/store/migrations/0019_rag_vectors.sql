-- The embedding vectors of long attached files (SPEC-audit.md, slice 26c; decisions 153 and 163). Only vectors: the
-- passages are cut again from the file. A row goes with its attachment, whichever path deletes that.
CREATE TABLE rag_vectors (
  doc_id TEXT NOT NULL REFERENCES attachments (id) ON DELETE CASCADE,
  model  TEXT NOT NULL,     -- the embedding model's id
  split  INTEGER NOT NULL,  -- the version of the cuts (rag.splitVersion)
  ord    INTEGER NOT NULL,  -- the passage's position in the file
  vector BLOB NOT NULL,     -- float32, little-endian; empty = the model refused the passage
  PRIMARY KEY (doc_id, model, split, ord)
) STRICT, WITHOUT ROWID;
