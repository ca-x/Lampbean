CREATE TABLE reading_plan (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
    revision INTEGER NOT NULL DEFAULT 0,
    name TEXT,
    minutes INTEGER,
    CHECK ((name IS NULL AND minutes IS NULL) OR
           (name IS NOT NULL AND length(trim(name)) BETWEEN 1 AND 100
            AND minutes IS NOT NULL AND minutes BETWEEN 1 AND 1440))
);
