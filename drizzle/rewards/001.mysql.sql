CREATE TABLE reward_campaign (
  id varchar(191) PRIMARY KEY,
  status varchar(191) NOT NULL,
  revision int NOT NULL,
  config text NOT NULL,
  issued int NOT NULL
);
CREATE INDEX idx_reward_campaign_0 ON reward_campaign (status);
CREATE TABLE reward_daily_usage (
  id varchar(191) PRIMARY KEY,
  campaign_id varchar(191) NOT NULL,
  day varchar(191) NOT NULL,
  issued int NOT NULL,
  claims int NOT NULL
);
CREATE UNIQUE INDEX idx_reward_daily_usage_0 ON reward_daily_usage (campaign_id, day);
CREATE TABLE reward_claim (
  id varchar(191) PRIMARY KEY,
  campaign_id varchar(191) NOT NULL,
  user_id varchar(191) NOT NULL,
  period varchar(191) NOT NULL,
  amount int NOT NULL,
  credit_id varchar(191) NOT NULL,
  claimed_at varchar(191) NOT NULL,
  expires_at varchar(191),
  title text NOT NULL
);
CREATE UNIQUE INDEX idx_reward_claim_0 ON reward_claim (campaign_id, user_id, period);
CREATE UNIQUE INDEX idx_reward_claim_1 ON reward_claim (credit_id);
CREATE INDEX idx_reward_claim_2 ON reward_claim (user_id, claimed_at);
CREATE INDEX idx_reward_claim_3 ON reward_claim (campaign_id, claimed_at);
CREATE INDEX idx_reward_claim_4 ON reward_claim (claimed_at);
