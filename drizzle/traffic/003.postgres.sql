CREATE TABLE IF NOT EXISTS traffic_google_sync (
  provider TEXT PRIMARY KEY NOT NULL,
  hours INTEGER NOT NULL,
  generation TEXT,
  lease_id TEXT,
  lease_until BIGINT,
  last_attempt BIGINT,
  last_success BIGINT,
  state TEXT NOT NULL,
  snapshot TEXT
);
