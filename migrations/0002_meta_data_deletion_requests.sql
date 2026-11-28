CREATE TABLE IF NOT EXISTS meta_data_deletion_requests (
  confirmation_code TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed')),
  requested_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_meta_data_deletion_requests_requested
  ON meta_data_deletion_requests (requested_at DESC);
