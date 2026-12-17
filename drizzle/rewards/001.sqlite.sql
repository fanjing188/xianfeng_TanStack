CREATE TABLE reward_campaign (
  id text PRIMARY KEY,
  status text NOT NULL,
  revision integer NOT NULL,
  config text NOT NULL,
  issued integer NOT NULL
);
CREATE INDEX idx_reward_campaign_0 ON reward_campaign (status);
CREATE TABLE reward_daily_usage (
  id text PRIMARY KEY,
  campaign_id text NOT NULL,
  day text NOT NULL,
  issued integer NOT NULL,
  claims integer NOT NULL
);
CREATE UNIQUE INDEX idx_reward_daily_usage_0 ON reward_daily_usage (campaign_id, day);
CREATE TABLE reward_claim (
  id text PRIMARY KEY,
  campaign_id text NOT NULL,
  user_id text NOT NULL,
  period text NOT NULL,
  amount integer NOT NULL,
  credit_id text NOT NULL,
  claimed_at text NOT NULL,
  expires_at text,
  title text NOT NULL
);
CREATE UNIQUE INDEX idx_reward_claim_0 ON reward_claim (campaign_id, user_id, period);
CREATE UNIQUE INDEX idx_reward_claim_1 ON reward_claim (credit_id);
CREATE INDEX idx_reward_claim_2 ON reward_claim (user_id, claimed_at);
CREATE INDEX idx_reward_claim_3 ON reward_claim (campaign_id, claimed_at);
CREATE INDEX idx_reward_claim_4 ON reward_claim (claimed_at);
