CREATE TABLE collections (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL COLLATE NOCASE,
    UNIQUE(user_id,id),
    UNIQUE(user_id,name)
);
CREATE TABLE collection_documents (
    user_id TEXT NOT NULL,
    collection_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    PRIMARY KEY(user_id,collection_id,doc_id),
    FOREIGN KEY(user_id,collection_id) REFERENCES collections(user_id,id) ON DELETE CASCADE,
    FOREIGN KEY(user_id,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX book_collections ON collection_documents(user_id,doc_id);
CREATE VIEW store_collections AS
SELECT c.id,c.user_id,c.name,count(d.id) AS doc_count
FROM collections c
LEFT JOIN collection_documents m ON m.user_id=c.user_id AND m.collection_id=c.id
LEFT JOIN documents d ON d.user_id=m.user_id AND d.id=m.doc_id AND d.deleted_at IS NULL
GROUP BY c.user_id,c.id;

CREATE TABLE devices (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    name TEXT NOT NULL,
    last_seen INTEGER NOT NULL,
    last_sync_at INTEGER,
    PRIMARY KEY(user_id,id)
);
INSERT INTO devices(user_id,id,name,last_seen)
SELECT user_id,device_id,device_id,min(unixepoch(),max(millis)/1000) FROM sync_log
WHERE entity IN ('annotation','progress','session') AND device_id!='server'
GROUP BY user_id,device_id;
ALTER TABLE users ADD COLUMN goal_minutes INTEGER NOT NULL DEFAULT 30 CHECK(goal_minutes BETWEEN 1 AND 1440);
ALTER TABLE users ADD COLUMN stats_enabled INTEGER NOT NULL DEFAULT 1 CHECK(stats_enabled IN (0,1));
ALTER TABLE users ADD COLUMN stats_since INTEGER NOT NULL DEFAULT 0;
CREATE INDEX owner_session_identity ON reading_sessions(user_id,id);
