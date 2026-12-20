CREATE TABLE traffic_crawler_event (
  id varchar(36) PRIMARY KEY,
  observed_at varchar(24) NOT NULL,
  host varchar(260) NOT NULL,
  safe_path varchar(128) NOT NULL,
  has_query integer NOT NULL,
  kind varchar(16) NOT NULL,
  family varchar(64) NOT NULL,
  proof varchar(24) NOT NULL,
  method varchar(4) NOT NULL,
  status_code integer NOT NULL,
  duration_ms integer,
  is_html integer NOT NULL
);

CREATE INDEX idx_crawler_event_path
  ON traffic_crawler_event (host, safe_path, family, observed_at, id);
CREATE INDEX idx_crawler_event_time
  ON traffic_crawler_event (observed_at, id);
