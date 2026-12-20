BEGIN;

CREATE TABLE traffic_crawler_event (
  id text PRIMARY KEY,
  observed_at text NOT NULL,
  host text NOT NULL,
  safe_path text NOT NULL,
  has_query integer NOT NULL,
  kind text NOT NULL,
  family text NOT NULL,
  proof text NOT NULL,
  method text NOT NULL,
  status_code integer NOT NULL,
  duration_ms integer,
  is_html integer NOT NULL
);

CREATE INDEX idx_crawler_event_path
  ON traffic_crawler_event (host, safe_path, family, observed_at, id);
CREATE INDEX idx_crawler_event_time
  ON traffic_crawler_event (observed_at, id);

COMMIT;
