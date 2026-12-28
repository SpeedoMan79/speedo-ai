CREATE TABLE IF NOT EXISTS model_config (
  tier TEXT PRIMARY KEY CHECK (tier IN ('fast','pro','max')),
  model TEXT NOT NULL DEFAULT '', thinking TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL DEFAULT '', enabled BOOLEAN NOT NULL DEFAULT true);
INSERT INTO model_config (tier) VALUES ('fast'),('pro'),('max') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS error_logs (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status INT, code TEXT, mode TEXT, model TEXT, message TEXT);
ALTER TABLE users ADD COLUMN IF NOT EXISTS daily_limit INT CHECK (daily_limit > 0);
ALTER TABLE users ADD COLUMN IF NOT EXISTS own_instruction TEXT NOT NULL DEFAULT '';
