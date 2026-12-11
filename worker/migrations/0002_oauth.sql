-- Storage for the OAuth provider that guards the MCP endpoint (/mcp).
-- @cloudflare/workers-oauth-provider expects a KV namespace; worker/src/kvD1.ts
-- gives it this table instead, so no new binding is needed. Keys and values
-- are the library's own: client records, grants and tokens. Tokens, codes and
-- client secrets are stored only as hashes, grant props encrypted.
CREATE TABLE IF NOT EXISTS oauth_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  metadata TEXT,
  expires_at INTEGER -- ms since epoch; NULL = never
);
CREATE INDEX IF NOT EXISTS oauth_kv_expires ON oauth_kv (expires_at);
