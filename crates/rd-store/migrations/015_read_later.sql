-- An explicit reading intention survives changes to folders and reading progress.
ALTER TABLE documents ADD COLUMN read_later INTEGER NOT NULL DEFAULT 0 CHECK(read_later IN (0,1));
