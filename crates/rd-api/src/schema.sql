CREATE TABLE IF NOT EXISTS reader_jobs (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, doc_id TEXT NOT NULL, kind TEXT NOT NULL,
 state TEXT NOT NULL, lang TEXT NOT NULL, page INTEGER, progress INTEGER NOT NULL DEFAULT 0,
 error TEXT, created INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_ocr ON reader_jobs(user_id,doc_id,coalesce(page,-1))
 WHERE state IN ('pending','running','paused');
CREATE TABLE IF NOT EXISTS reader_job_checkpoints (
 job_id TEXT PRIMARY KEY REFERENCES reader_jobs(id) ON DELETE CASCADE, next_page INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reader_fonts (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, hash TEXT NOT NULL, face INTEGER NOT NULL,
 family TEXT NOT NULL, style TEXT NOT NULL, weight INTEGER NOT NULL, mime TEXT NOT NULL,
 size INTEGER NOT NULL, coverage TEXT NOT NULL, shared INTEGER NOT NULL DEFAULT 0,
 UNIQUE(user_id,hash,face)
);
CREATE TABLE IF NOT EXISTS reader_transfers (
 id TEXT PRIMARY KEY, owner TEXT, device TEXT NOT NULL, peer TEXT NOT NULL, code_hash TEXT NOT NULL,
 sender_hash TEXT NOT NULL, state TEXT NOT NULL, expires INTEGER NOT NULL, files INTEGER NOT NULL DEFAULT 0,
 created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reader_uploads (
 id TEXT PRIMARY KEY, transfer_id TEXT NOT NULL REFERENCES reader_transfers(id) ON DELETE CASCADE,
 name TEXT NOT NULL, size INTEGER NOT NULL, doc_id TEXT, received INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS reader_kosync_accounts (
 user_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, key_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reader_code_attempts (
 user_id TEXT PRIMARY KEY, window INTEGER NOT NULL, n INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reader_kosync_progress (
 user_id TEXT NOT NULL, document TEXT NOT NULL, data TEXT NOT NULL,
 PRIMARY KEY(user_id,document)
);
CREATE TABLE IF NOT EXISTS reader_account_uploads (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL,
 received INTEGER NOT NULL DEFAULT 0, doc_id TEXT, expires INTEGER NOT NULL,
 UNIQUE(owner,name,size,sha256)
);
CREATE INDEX IF NOT EXISTS account_upload_expiry ON reader_account_uploads(expires);
CREATE TABLE IF NOT EXISTS reader_assistant (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 enabled INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0,
 text_config BLOB, speech_config BLOB
);
CREATE TABLE IF NOT EXISTS reader_device_send (
 owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 0,
 config BLOB,
 PRIMARY KEY(owner,kind)
);
CREATE TABLE IF NOT EXISTS reader_voices (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name TEXT NOT NULL, profile BLOB NOT NULL, UNIQUE(owner,name)
);
