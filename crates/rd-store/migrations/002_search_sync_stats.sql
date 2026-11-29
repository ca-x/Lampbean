CREATE TABLE search_entries (
    rowid INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    source TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    locator TEXT NOT NULL,
    body TEXT NOT NULL,
    terms TEXT NOT NULL,
    UNIQUE(user_id,doc_id,source,entry_id),
    FOREIGN KEY(user_id,doc_id) REFERENCES documents(user_id,id)
);
CREATE VIRTUAL TABLE store_fts USING fts5(body,terms,content='search_entries',content_rowid='rowid',
    tokenize='unicode61 remove_diacritics 2');
CREATE TRIGGER search_insert AFTER INSERT ON search_entries BEGIN
    INSERT INTO store_fts(rowid,body,terms) VALUES(new.rowid,new.body,new.terms);
END;
CREATE TRIGGER search_remove AFTER DELETE ON search_entries BEGIN
    INSERT INTO store_fts(store_fts,rowid,body,terms) VALUES('delete',old.rowid,old.body,old.terms);
END;
CREATE TRIGGER search_update AFTER UPDATE ON search_entries BEGIN
    INSERT INTO store_fts(store_fts,rowid,body,terms) VALUES('delete',old.rowid,old.body,old.terms);
    INSERT INTO store_fts(rowid,body,terms) VALUES(new.rowid,new.body,new.terms);
END;
CREATE TABLE sync_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    entity TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    id TEXT NOT NULL,
    op TEXT NOT NULL,
    millis INTEGER NOT NULL,
    counter INTEGER NOT NULL,
    device_id TEXT NOT NULL,
    data TEXT NOT NULL CHECK(json_valid(data)),
    FOREIGN KEY(user_id,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX sync_pull ON sync_log(user_id,seq);
CREATE INDEX entity_version ON sync_log(user_id,entity,doc_id,id,seq DESC);
CREATE TABLE sync_receipts (
    user_id TEXT NOT NULL REFERENCES users(id),
    op_id TEXT NOT NULL,
    digest BLOB NOT NULL,
    response TEXT NOT NULL,
    PRIMARY KEY(user_id,op_id)
);
CREATE TABLE reading_sessions (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    active INTEGER NOT NULL,
    page INTEGER,
    active_secs INTEGER NOT NULL CHECK(active_secs >= 0),
    PRIMARY KEY(user_id,doc_id,id),
    FOREIGN KEY(user_id,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX recent_session ON reading_sessions(user_id,device_id,last_at DESC,id DESC);
CREATE TABLE reading_days (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    day TEXT NOT NULL,
    seconds INTEGER NOT NULL CHECK(seconds >= 0),
    PRIMARY KEY(user_id,doc_id,session_id,day),
    FOREIGN KEY(user_id,doc_id,session_id) REFERENCES reading_sessions(user_id,doc_id,id)
);
CREATE TABLE heartbeats (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    device_id TEXT NOT NULL,
    at INTEGER NOT NULL,
    active INTEGER NOT NULL,
    page INTEGER,
    PRIMARY KEY(user_id,device_id,at),
    FOREIGN KEY(user_id,doc_id) REFERENCES documents(user_id,id)
);
CREATE INDEX heartbeat_expiry ON heartbeats(at);
