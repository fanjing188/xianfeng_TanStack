CREATE TABLE IF NOT EXISTS traffic_google_sync (
  provider VARCHAR(16) PRIMARY KEY NOT NULL,
  hours INTEGER NOT NULL,
  generation VARCHAR(64),
  lease_id VARCHAR(64),
  lease_until BIGINT,
  last_attempt BIGINT,
  last_success BIGINT,
  state VARCHAR(64) NOT NULL,
  snapshot LONGTEXT
);
