import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parents[1]
connection = sqlite3.connect(":memory:")
connection.executescript((root / "schema.sql").read_text())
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
if status_default not in ("'connected'", '"connected"'):
    raise SystemExit(f"Unexpected token_status default: {status_default!r}")

print("Token lifecycle migration test passed.")
