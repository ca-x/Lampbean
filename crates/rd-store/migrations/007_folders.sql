CREATE TABLE folders (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL COLLATE NOCASE CHECK (length(CAST(name AS BLOB)) BETWEEN 1 AND 200),
    parent_id TEXT CHECK (parent_id <> id),
    UNIQUE(user_id, id),
    FOREIGN KEY(user_id, parent_id) REFERENCES folders(user_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE UNIQUE INDEX root_folder_names ON folders(user_id, name) WHERE parent_id IS NULL;
CREATE UNIQUE INDEX child_folder_names ON folders(user_id, parent_id, name) WHERE parent_id IS NOT NULL;

-- A missing placement means the book is at the root. Composite references
-- enforce ownership even for writers using the shared SQLite connection.
CREATE TABLE document_folders (
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    folder_id TEXT NOT NULL,
    PRIMARY KEY(user_id, doc_id),
    FOREIGN KEY(user_id, doc_id) REFERENCES documents(user_id, id) ON DELETE CASCADE,
    FOREIGN KEY(user_id, folder_id) REFERENCES folders(user_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX folder_contents ON document_folders(user_id, folder_id, doc_id);

DROP VIEW store_documents;
CREATE VIEW store_documents AS
SELECT d.*, f.folder_id, '/api/v1/docs/' || d.id || '/cover' AS cover_url,
    coalesce((SELECT CAST(json_extract(p.data,'$.percent') AS REAL)
        FROM progress p WHERE p.user_id=d.user_id AND p.doc_id=d.id
        ORDER BY p.millis DESC,p.counter DESC,p.device_id DESC LIMIT 1), 0.0) AS percent
FROM documents d LEFT JOIN document_folders f ON f.user_id=d.user_id AND f.doc_id=d.id;
