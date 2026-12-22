-- The links between an answer and the passages of its files (SPEC-audit.md, slice 27a; decision 198): the `links` of its
-- last answer.linked as JSON. An answer that was matched without a hit has [].
ALTER TABLE messages ADD COLUMN links TEXT;  -- NULL: not matched
