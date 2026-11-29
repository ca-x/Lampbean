ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0 CHECK(disabled IN (0,1));
ALTER TABLE users ADD COLUMN locale TEXT NOT NULL DEFAULT 'en';
ALTER TABLE auth_sessions ADD COLUMN session_id TEXT;
UPDATE auth_sessions SET session_id = lower(hex(randomblob(16)));
CREATE UNIQUE INDEX session_identity ON auth_sessions(session_id);
CREATE INDEX owner_sessions ON auth_sessions(user_id,expires_at);
CREATE TABLE invites (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    secret_hash BLOB NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('admin','member')),
    expires_at INTEGER NOT NULL
);
CREATE INDEX owner_clock ON sync_log(user_id,millis DESC,counter DESC);
CREATE INDEX active_book_days ON reading_days(user_id,day);
