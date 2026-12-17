CREATE TABLE traffic_hourly_stat (
  id varchar(36) PRIMARY KEY,
  hour_bucket varchar(24) NOT NULL,
  path_group varchar(64) NOT NULL,
  traffic_class varchar(24) NOT NULL,
  bot_family varchar(32) NOT NULL,
  country varchar(2) NOT NULL,
  source_host varchar(100) NOT NULL,
  device_type varchar(8) NOT NULL,
  requests integer NOT NULL,
  unique_visitors integer NOT NULL,
  engaged_visitors integer NOT NULL,
  status_2xx integer NOT NULL,
  status_3xx integer NOT NULL,
  status_4xx integer NOT NULL,
  status_5xx integer NOT NULL,
  updated_at varchar(24) NOT NULL
);

CREATE TABLE traffic_visit_log (
  id varchar(36) PRIMARY KEY,
  network_hash varchar(64) NOT NULL,
  path varchar(180) NOT NULL,
  path_group varchar(64) NOT NULL,
  status_code integer NOT NULL,
  traffic_class varchar(24) NOT NULL,
  bot_family varchar(32) NOT NULL,
  score integer NOT NULL,
  reasons varchar(300) NOT NULL,
  country varchar(2) NOT NULL,
  asn varchar(10) NOT NULL,
  source_host varchar(100) NOT NULL,
  utm_source varchar(64) NOT NULL,
  device_type varchar(8) NOT NULL,
  js_verified integer NOT NULL,
  human_engaged integer NOT NULL,
  dwell_bucket varchar(12) NOT NULL,
  created_at varchar(24) NOT NULL
);

CREATE UNIQUE INDEX uq_traffic_hourly_dimension ON traffic_hourly_stat
  (hour_bucket, path_group, traffic_class, bot_family, country, source_host, device_type);
CREATE INDEX idx_traffic_hourly_bucket ON traffic_hourly_stat (hour_bucket);
CREATE INDEX idx_traffic_visit_created ON traffic_visit_log (created_at);
CREATE INDEX idx_traffic_visit_network_path ON traffic_visit_log (network_hash, path, created_at);
CREATE INDEX idx_traffic_visit_class ON traffic_visit_log (traffic_class);
