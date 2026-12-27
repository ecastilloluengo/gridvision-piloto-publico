
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  subscription TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  last_test INTEGER NOT NULL DEFAULT 0,
  last_result TEXT NOT NULL DEFAULT 'none'
);
