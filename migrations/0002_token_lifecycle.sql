-- Non-destructive extension of social_accounts.
-- Apply only after reviewing the migration plan; this file is not executed automatically.
ALTER TABLE social_accounts ADD COLUMN refresh_expires_at TEXT;
ALTER TABLE social_accounts ADD COLUMN token_status TEXT NOT NULL DEFAULT 'check_required';
ALTER TABLE social_accounts ADD COLUMN last_refreshed_at TEXT;
ALTER TABLE social_accounts ADD COLUMN last_error TEXT;
ALTER TABLE social_accounts ADD COLUMN refresh_lock_id TEXT;
ALTER TABLE social_accounts ADD COLUMN refresh_lock_until TEXT;
