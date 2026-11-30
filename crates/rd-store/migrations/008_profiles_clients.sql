ALTER TABLE users ADD COLUMN nickname TEXT;
ALTER TABLE users ADD COLUMN avatar_hash TEXT;
CREATE TABLE user_avatars (
    user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    png BLOB NOT NULL
);
ALTER TABLE auth_sessions ADD COLUMN client_name TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_sessions ADD COLUMN parent_id TEXT REFERENCES auth_sessions(session_id) ON DELETE CASCADE;
CREATE INDEX client_windows ON auth_sessions(parent_id);
-- Replace the previous 30-second handoff tickets, which did not record their issuing login.
DROP TABLE IF EXISTS reader_bridges;
CREATE TABLE client_handoffs (
    hash BLOB PRIMARY KEY NOT NULL,
    parent_id TEXT NOT NULL REFERENCES auth_sessions(session_id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);
