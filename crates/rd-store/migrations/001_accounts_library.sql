CREATE TABLE users (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT COLLATE NOCASE NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('admin','member')),
    password_hash TEXT,
    quota_bytes INTEGER NOT NULL DEFAULT 1073741824 CHECK(quota_bytes >= 0),
    tz TEXT NOT NULL DEFAULT 'UTC',
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE UNIQUE INDEX only_one_local_user ON users((1)) WHERE password_hash IS NULL;
CREATE TABLE auth_sessions (
    secret_hash BLOB PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at INTEGER NOT NULL
);
CREATE INDEX session_expiry ON auth_sessions(expires_at);
CREATE TABLE local_bootstraps (
    secret_hash BLOB PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    expires_at INTEGER NOT NULL
);
CREATE TABLE api_keys (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('read','opds')),
    secret_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX owner_keys ON api_keys(user_id);
CREATE TABLE documents (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    hash TEXT NOT NULL,
    title TEXT NOT NULL,
    authors TEXT NOT NULL,
    lang TEXT NOT NULL,
    format TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('fixed','reflow')),
    pages INTEGER NOT NULL CHECK(pages >= 0),
    size INTEGER NOT NULL CHECK(size >= 0),
    added_at INTEGER NOT NULL DEFAULT (unixepoch()),
    deleted_at INTEGER,
    UNIQUE(user_id, hash),
    UNIQUE(user_id, id)
);
CREATE INDEX owner_shelf ON documents(user_id, deleted_at, added_at, id);
CREATE TABLE annotations (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),
    deleted_at INTEGER,
    PRIMARY KEY(user_id, doc_id, id),
    FOREIGN KEY(user_id, doc_id) REFERENCES documents(user_id, id)
);
CREATE TABLE progress (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    millis INTEGER NOT NULL,
    counter INTEGER NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),
    PRIMARY KEY(user_id, doc_id, device_id),
    FOREIGN KEY(user_id, doc_id) REFERENCES documents(user_id, id)
);
CREATE INDEX latest_position ON progress(user_id,doc_id,millis DESC,counter DESC,device_id DESC);
CREATE VIEW store_documents AS
SELECT d.*, '/api/v1/docs/' || d.id || '/cover' AS cover_url,
    coalesce((SELECT CAST(json_extract(p.data,'$.percent') AS REAL)
        FROM progress p WHERE p.user_id=d.user_id AND p.doc_id=d.id
        ORDER BY p.millis DESC,p.counter DESC,p.device_id DESC LIMIT 1), 0.0) AS percent
FROM documents d;
