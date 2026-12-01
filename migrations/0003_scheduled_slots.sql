-- Additive schedule ledger. Apply only after review and explicit staging approval.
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
