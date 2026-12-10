-- One row per family. id = SHA-256 of the family key; the key itself is never stored.
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);

-- Append-only review log. seq is the pull cursor.
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id TEXT NOT NULL,
  id TEXT NOT NULL,
  body TEXT NOT NULL,
  UNIQUE (family_id, id)
);
CREATE INDEX IF NOT EXISTS events_family_seq ON events (family_id, seq);

-- Small JSON documents: 'settings' and 'deck:<deckId>'.
CREATE TABLE IF NOT EXISTS docs (
  family_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (family_id, kind)
);
