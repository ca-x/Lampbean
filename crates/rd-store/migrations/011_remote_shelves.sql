-- Copies are ordinary library documents. Their provenance survives removal of a connection.
ALTER TABLE documents ADD COLUMN cloud_downloaded INTEGER NOT NULL DEFAULT 0 CHECK(cloud_downloaded IN (0,1));
CREATE TABLE remote_plugins (
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    activation INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (owner,provider)
);
CREATE TABLE remote_sources (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    provider TEXT NOT NULL,
    name TEXT COLLATE NOCASE NOT NULL,
    sealed BLOB NOT NULL,
    generation INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER,
    UNIQUE(owner,id),
    UNIQUE(owner,name),
    FOREIGN KEY(owner,provider) REFERENCES remote_plugins(owner,provider) ON DELETE CASCADE
);
CREATE TABLE remote_objects (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    source_id TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER,
    version TEXT,
    revision INTEGER NOT NULL DEFAULT 1,
    seen INTEGER NOT NULL,
    doc_id TEXT,
    UNIQUE(source_id,path),
    FOREIGN KEY(owner,source_id) REFERENCES remote_sources(owner,id) ON DELETE CASCADE,
    FOREIGN KEY(owner,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX remote_objects_owner ON remote_objects(owner,source_id);
CREATE INDEX remote_objects_copy ON remote_objects(owner,doc_id) WHERE doc_id IS NOT NULL;
-- Trash and restore keep the link so availability follows the live copy. Purge retires its ID.
CREATE TRIGGER detach_purged_remote_copy AFTER UPDATE OF hash ON documents
WHEN new.hash LIKE 'purged:%'
BEGIN
    UPDATE remote_objects SET doc_id=NULL, revision=revision+1 WHERE owner=new.user_id AND doc_id=new.id;
END;
CREATE TRIGGER invalidate_remote_copy AFTER UPDATE OF deleted_at ON documents
WHEN old.deleted_at IS NOT new.deleted_at
BEGIN
    UPDATE remote_objects SET revision=revision+1 WHERE owner=new.user_id AND doc_id=new.id;
END;
CREATE TABLE remote_downloads (
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    title TEXT NOT NULL,
    path TEXT NOT NULL,
    source_name TEXT NOT NULL,
    folder_name TEXT,
    downloaded_at INTEGER NOT NULL DEFAULT (unixepoch()),
    redownload INTEGER NOT NULL CHECK(redownload IN (0,1)),
    PRIMARY KEY(owner,id),
    FOREIGN KEY(owner,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX remote_downloads_time ON remote_downloads(owner,downloaded_at DESC,id DESC);

-- Short-lived retry receipts contain IDs only. Clearing visible history must not replay a download.
CREATE TABLE remote_download_receipts (
    owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    folder_id TEXT,
    redownload INTEGER NOT NULL,
    expires_at INTEGER NOT NULL DEFAULT (unixepoch()+86400),
    PRIMARY KEY(owner,id),
    FOREIGN KEY(owner,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX remote_download_receipt_expiry ON remote_download_receipts(expires_at);
