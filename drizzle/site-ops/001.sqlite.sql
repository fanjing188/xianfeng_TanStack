CREATE TABLE IF NOT EXISTS site_ops_state (
  id TEXT PRIMARY KEY NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  lease_id TEXT,
  lease_until INTEGER,
  updated_at INTEGER NOT NULL
);
