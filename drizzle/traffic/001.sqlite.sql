BEGIN;

CREATE TABLE traffic_hourly_stat (
  id text PRIMARY KEY,
  hour_bucket text NOT NULL,
  path_group text NOT NULL,
  traffic_class text NOT NULL,
  bot_family text NOT NULL,
  country text NOT NULL,
  source_host text NOT NULL,
  device_type text NOT NULL,
  requests integer NOT NULL,
  unique_visitors integer NOT NULL,
  engaged_visitors integer NOT NULL,
  status_2xx integer NOT NULL,
  status_3xx integer NOT NULL,
  status_4xx integer NOT NULL,
  status_5xx integer NOT NULL,
  updated_at text NOT NULL
);

CREATE TABLE traffic_visit_log (
  id text PRIMARY KEY,
  network_hash text NOT NULL,
  path text NOT NULL,
  path_group text NOT NULL,
  status_code integer NOT NULL,
  traffic_class text NOT NULL,
  bot_family text NOT NULL,
  score integer NOT NULL,
  reasons text NOT NULL,
  country text NOT NULL,
  asn text NOT NULL,
  source_host text NOT NULL,
  utm_source text NOT NULL,
  device_type text NOT NULL,
  js_verified integer NOT NULL,
  human_engaged integer NOT NULL,
  dwell_bucket text NOT NULL,
  created_at text NOT NULL
);

CREATE UNIQUE INDEX uq_traffic_hourly_dimension ON traffic_hourly_stat
  (hour_bucket, path_group, traffic_class, bot_family, country, source_host, device_type);
CREATE INDEX idx_traffic_hourly_bucket ON traffic_hourly_stat (hour_bucket);
CREATE INDEX idx_traffic_visit_created ON traffic_visit_log (created_at);
CREATE INDEX idx_traffic_visit_network_path ON traffic_visit_log (network_hash, path, created_at);
CREATE INDEX idx_traffic_visit_class ON traffic_visit_log (traffic_class);

COMMIT;
