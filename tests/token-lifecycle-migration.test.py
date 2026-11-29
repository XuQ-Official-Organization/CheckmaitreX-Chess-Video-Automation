import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
connection = sqlite3.connect(":memory:")
connection.executescript((root / "schema.sql").read_text())
connection.execute(
    """INSERT INTO social_accounts
       (platform, account_name, external_id, access_token, refresh_token, expires_at, scopes, extra, connected_at)
       VALUES ('youtube', 'Existing Channel', 'channel-1', 'encrypted-access', 'encrypted-refresh',
               '2026-11-29T00:00:00.000Z', 'youtube.upload', '{}', '2026-11-01T00:00:00.000Z')"""
)
connection.executescript((root / "migrations/0002_token_lifecycle.sql").read_text())

columns = {
    row[1]: row
    for row in connection.execute("PRAGMA table_info(social_accounts)").fetchall()
}
required = {
    "refresh_expires_at",
    "token_status",
    "last_refreshed_at",
    "last_error",
    "refresh_lock_id",
    "refresh_lock_until",
}
missing = required - columns.keys()
if missing:
    raise SystemExit(f"Migration missing columns: {sorted(missing)}")

status_default = columns["token_status"][4]
if status_default not in ("'check_required'", '"check_required"'):
    raise SystemExit(f"Unexpected token_status default: {status_default!r}")

existing = connection.execute(
    "SELECT account_name, access_token, token_status FROM social_accounts WHERE platform = 'youtube'"
).fetchone()
if existing != ("Existing Channel", "encrypted-access", "check_required"):
    raise SystemExit(f"Existing account was not preserved with safe initial status: {existing!r}")

print("Token lifecycle migration test passed.")
