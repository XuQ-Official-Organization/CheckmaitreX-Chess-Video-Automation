-- Safe, additive schema for the isolated video-only database.
-- No DROP statements and no social-publishing tables.

CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  slot INTEGER NOT NULL,
  angle TEXT NOT NULL,
  topic_key TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  variants TEXT NOT NULL DEFAULT '{}',
  duration_sec REAL NOT NULL,
  size_bytes INTEGER NOT NULL,
  ply_count INTEGER NOT NULL,
  content_source TEXT NOT NULL DEFAULT 'llm',
  seed TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL DEFAULT 'generated',
  review_note TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_day_slot ON videos (day, slot);
CREATE INDEX IF NOT EXISTS idx_videos_created ON videos (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_topic_key ON videos (topic_key);
CREATE INDEX IF NOT EXISTS idx_videos_review ON videos (review_status, created_at DESC);

CREATE TABLE IF NOT EXISTS render_jobs (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  slot INTEGER NOT NULL,
  angle TEXT NOT NULL,
  topic_key TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_render_jobs_day_slot ON render_jobs (day, slot);
CREATE INDEX IF NOT EXISTS idx_render_jobs_status ON render_jobs (status, created_at DESC);
