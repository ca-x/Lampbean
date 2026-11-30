CREATE INDEX book_session_time ON reading_sessions(user_id, doc_id, last_at DESC);

DROP VIEW store_documents;
CREATE VIEW store_documents AS
SELECT d.*, f.folder_id, '/api/v1/docs/' || d.id || '/cover' AS cover_url,
       coalesce(CAST(json_extract(p.data,'$.percent') AS REAL), 0.0) AS percent,
       nullif(max(coalesce(p.millis, -1), coalesce((
           SELECT s.last_at * 1000 FROM reading_sessions s
           WHERE s.user_id = d.user_id AND s.doc_id = d.id
           ORDER BY s.last_at DESC LIMIT 1
       ), -1)), -1) AS last_read_at
FROM documents d
LEFT JOIN document_folders f ON f.user_id = d.user_id AND f.doc_id = d.id
LEFT JOIN progress p ON p.rowid = (
    SELECT latest.rowid FROM progress latest
    WHERE latest.user_id = d.user_id AND latest.doc_id = d.id
    ORDER BY latest.millis DESC, latest.counter DESC, latest.device_id DESC LIMIT 1
);
