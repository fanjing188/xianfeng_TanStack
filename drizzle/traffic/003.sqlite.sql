CREATE TABLE IF NOT EXISTS traffic_google_sync (
  provider TEXT PRIMARY KEY NOT NULL,
  hours INTEGER NOT NULL,
  generation TEXT,
  lease_id TEXT,
  lease_until INTEGER,
  last_attempt INTEGER,
  last_success INTEGER,
  state TEXT NOT NULL,
  snapshot TEXT
);
