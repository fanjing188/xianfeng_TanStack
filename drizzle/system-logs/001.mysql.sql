CREATE TABLE system_log (
  id VARCHAR(191) PRIMARY KEY,
  category VARCHAR(191) NOT NULL,
  level VARCHAR(191) NOT NULL,
  event VARCHAR(191) NOT NULL,
  source VARCHAR(191) NOT NULL,
  actor_id VARCHAR(191),
  code VARCHAR(191),
  reference VARCHAR(191),
  duration_ms INT,
  created_at TIMESTAMP(3) NOT NULL,
  KEY idx_system_log_created (created_at),
  KEY idx_system_log_category_created (category, created_at)
);
