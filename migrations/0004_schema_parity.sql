-- Restore additive schema parity for databases initialized from partial prototypes.
-- Safe for production: existing tables and indexes are left intact.
-- Safe for staging: creates the missing OAuth, account, and publishing-ledger tables.

CREATE TABLE IF NOT EXISTS social_accounts (
  platform      TEXT PRIMARY KEY,
  account_name  TEXT,
  external_id   TEXT,
  access_token  TEXT NOT NULL,
  refresh_token TEXT,
  expires_at    TEXT,
  scopes        TEXT,
  extra         TEXT NOT NULL DEFAULT '{}',
  connected_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state         TEXT PRIMARY KEY,
  platform      TEXT NOT NULL,
  code_verifier TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id               TEXT PRIMARY KEY,
  video_id         TEXT NOT NULL,
  platform         TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  platform_post_id TEXT,
  post_url         TEXT,
  error            TEXT,
  attempts         INTEGER NOT NULL DEFAULT 0,
  posted_at        TEXT,
  created_at       TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_video_platform
  ON posts (video_id, platform);

CREATE INDEX IF NOT EXISTS idx_posts_status
  ON posts (status, created_at DESC);

-- Production's current render_jobs table lacked the uniqueness constraint
-- already present in staging. A read-only duplicate audit found no collisions.
CREATE UNIQUE INDEX IF NOT EXISTS idx_render_jobs_day_slot
  ON render_jobs (day, slot);
