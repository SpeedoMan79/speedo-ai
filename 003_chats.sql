CREATE TABLE IF NOT EXISTS chats (
  user_id    INTEGER NOT NULL REFERENCES users(id),
  id         BIGINT NOT NULL,
  mode       TEXT NOT NULL CHECK (mode IN ('chat','code')),
  title      TEXT NOT NULL,
  msgs       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);
