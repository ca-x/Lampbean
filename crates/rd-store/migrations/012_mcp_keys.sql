-- Keep existing tokens valid and outside the MCP-only credential scope.
DROP VIEW store_live_credentials;
ALTER TABLE api_keys RENAME TO old_api_keys;
CREATE TABLE api_keys (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('read','opds','mcp')),
    secret_hash BLOB NOT NULL UNIQUE,
    created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT INTO api_keys SELECT id,user_id,name,scope,secret_hash,created_at FROM old_api_keys;
DROP TABLE old_api_keys;
CREATE INDEX owner_keys ON api_keys(user_id);
CREATE VIEW store_live_credentials(secret_hash, user_id, scope) AS
SELECT secret_hash, user_id, NULL FROM auth_sessions WHERE expires_at > unixepoch()
UNION ALL
SELECT secret_hash, user_id, scope FROM api_keys;
