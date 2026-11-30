-- Each request joins the matching credential to its current owner in one read snapshot.
CREATE VIEW store_live_credentials(secret_hash, user_id, scope) AS
SELECT secret_hash, user_id, NULL FROM auth_sessions WHERE expires_at > unixepoch()
UNION ALL
SELECT secret_hash, user_id, scope FROM api_keys;
