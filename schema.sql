DROP TABLE IF EXISTS scheduled_slots;
DROP TABLE IF EXISTS videos;
DROP TABLE IF EXISTS social_accounts;
DROP TABLE IF EXISTS oauth_states;
DROP TABLE IF EXISTS posts;
DROP TABLE IF EXISTS render_jobs;

CREATE TABLE videos (
  id             TEXT PRIMARY KEY,
  day            TEXT NOT NULL,
  slot           INTEGER NOT NULL,
  angle          TEXT NOT NULL,
  topic_key      TEXT NOT NULL,
  title          TEXT NOT NULL,
  subtitle       TEXT NOT NULL,
  r2_key         TEXT NOT NULL,
  variants       TEXT NOT NULL DEFAULT '{}',
  duration_sec   REAL NOT NULL,
  size_bytes     INTEGER NOT NULL,
  ply_count      INTEGER NOT NULL,
  content_source TEXT NOT NULL DEFAULT 'llm',
  seed           TEXT NOT NULL DEFAULT '',
  review_status  TEXT NOT NULL DEFAULT 'pending',
  review_note    TEXT,
  reviewed_at    TEXT,
  created_at     TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_videos_day_slot ON videos (day, slot);
CREATE INDEX idx_videos_created ON videos (created_at DESC);
CREATE INDEX idx_videos_topic_key ON videos (topic_key);
CREATE INDEX idx_videos_review ON videos (review_status, created_at DESC);

CREATE TABLE render_jobs (
  id         TEXT PRIMARY KEY,
  day        TEXT NOT NULL,
  slot       INTEGER NOT NULL,
  angle      TEXT NOT NULL,
  topic_key  TEXT NOT NULL,
  title      TEXT NOT NULL,
  subtitle  TEXT NOT NULL,
  payload    TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',
  error      TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_render_jobs_status ON render_jobs (status, created_at DESC);
CREATE UNIQUE INDEX idx_render_jobs_day_slot ON render_jobs (day, slot);

CREATE TABLE social_accounts (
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

CREATE TABLE oauth_states (
  state         TEXT PRIMARY KEY,
  platform      TEXT NOT NULL,
  code_verifier TEXT,
  created_at    TEXT NOT NULL
);

CREATE TABLE posts (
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

CREATE UNIQUE INDEX idx_posts_video_platform ON posts (video_id, platform);
CREATE INDEX idx_posts_status ON posts (status, created_at DESC);

CREATE TABLE IF NOT EXISTS scheduled_slots (
  day TEXT NOT NULL,
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 3),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'dispatching', 'generating', 'rendering', 'completed', 'published', 'failed')),
  job_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (day, slot)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_slots_status
  ON scheduled_slots (status, updated_at);
