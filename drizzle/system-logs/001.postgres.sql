BEGIN;
CREATE TABLE system_log (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  level TEXT NOT NULL,
  event TEXT NOT NULL,
  source TEXT NOT NULL,
  actor_id TEXT,
  code TEXT,
  reference TEXT,
  duration_ms INTEGER,
  created_at TIMESTAMP NOT NULL
);
CREATE INDEX idx_system_log_created ON system_log (created_at);
CREATE INDEX idx_system_log_category_created ON system_log (category, created_at);
COMMIT;
