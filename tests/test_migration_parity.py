from __future__ import annotations

from pathlib import Path
import sqlite3
import unittest

ROOT = Path(__file__).resolve().parents[1]


class MigrationParityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.db = sqlite3.connect(":memory:")
        # Reproduce the partial staging baseline observed in the live D1 schema.
        self.db.executescript("""
            CREATE TABLE videos (
              id TEXT PRIMARY KEY, day TEXT NOT NULL, slot INTEGER NOT NULL,
              angle TEXT NOT NULL, topic_key TEXT NOT NULL, title TEXT NOT NULL,
              subtitle TEXT NOT NULL, r2_key TEXT NOT NULL, variants TEXT NOT NULL DEFAULT '{}',
              duration_sec REAL NOT NULL, size_bytes INTEGER NOT NULL, ply_count INTEGER NOT NULL,
              content_source TEXT NOT NULL DEFAULT 'llm', seed TEXT NOT NULL DEFAULT '',
              review_status TEXT NOT NULL DEFAULT 'generated', review_note TEXT,
              reviewed_at TEXT, created_at TEXT NOT NULL
            );
            CREATE TABLE render_jobs (
              id TEXT PRIMARY KEY, day TEXT NOT NULL, slot INTEGER NOT NULL,
              angle TEXT NOT NULL, topic_key TEXT NOT NULL, title TEXT NOT NULL,
              subtitle TEXT NOT NULL, payload TEXT NOT NULL,
              status TEXT NOT NULL DEFAULT 'pending', error TEXT,
              created_at TEXT NOT NULL, updated_at TEXT NOT NULL
            );
            CREATE UNIQUE INDEX idx_render_jobs_day_slot ON render_jobs(day, slot);
        """)

    def tearDown(self) -> None:
        self.db.close()

    def test_additive_migrations_restore_required_tables_and_indexes(self) -> None:
        for migration in ("0003_scheduled_slots.sql", "0004_schema_parity.sql"):
            self.db.executescript((ROOT / "migrations" / migration).read_text(encoding="utf-8"))

        tables = {
            row[0] for row in self.db.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            )
        }
        self.assertTrue(
            {"videos", "render_jobs", "scheduled_slots", "social_accounts", "oauth_states", "posts"}
            .issubset(tables)
        )

        oauth_columns = {
            row[1] for row in self.db.execute("PRAGMA table_info(oauth_states)")
        }
        self.assertIn("code_verifier", oauth_columns)

        for table, index, must_be_unique in (
            ("posts", "idx_posts_video_platform", True),
            ("posts", "idx_posts_status", False),
            ("render_jobs", "idx_render_jobs_day_slot", True),
        ):
            indexes = {
                row[1]: row[2] for row in self.db.execute(f"PRAGMA index_list({table})")
            }
            self.assertIn(index, indexes)
            self.assertEqual(
                indexes[index], int(must_be_unique),
                f"{index} uniqueness does not match the intended schema",
            )

        # Reapplying the additive migrations must be harmless.
        for migration in ("0003_scheduled_slots.sql", "0004_schema_parity.sql"):
            self.db.executescript((ROOT / "migrations" / migration).read_text(encoding="utf-8"))

    def test_local_schema_matches_additive_migration_contract(self) -> None:
        db = sqlite3.connect(":memory:")
        try:
            db.executescript((ROOT / "schema.sql").read_text(encoding="utf-8"))
            for migration in ("0003_scheduled_slots.sql", "0004_schema_parity.sql"):
                db.executescript((ROOT / "migrations" / migration).read_text(encoding="utf-8"))
            oauth_columns = {
                row[1] for row in db.execute("PRAGMA table_info(oauth_states)")
            }
            self.assertIn("code_verifier", oauth_columns)
            self.assertEqual(
                db.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='scheduled_slots'").fetchone()[0],
                1,
            )
        finally:
            db.close()

    def test_production_baseline_receives_missing_render_job_unique_index(self) -> None:
        db = sqlite3.connect(":memory:")
        try:
            db.execute(
                "CREATE TABLE render_jobs (id TEXT PRIMARY KEY, day TEXT NOT NULL, slot INTEGER NOT NULL)"
            )
            for migration in ("0003_scheduled_slots.sql", "0004_schema_parity.sql"):
                db.executescript((ROOT / "migrations" / migration).read_text(encoding="utf-8"))
            indexes = {
                row[1]: row[2] for row in db.execute("PRAGMA index_list(render_jobs)")
            }
            self.assertEqual(indexes.get("idx_render_jobs_day_slot"), 1)
        finally:
            db.close()

    def test_migrations_do_not_drop_existing_video_or_job_rows(self) -> None:
        self.db.execute(
            """INSERT INTO videos
               (id, day, slot, angle, topic_key, title, subtitle, r2_key,
                duration_sec, size_bytes, ply_count, created_at)
               VALUES ('video-1','2026-12-01',0,'angle','topic','title','subtitle',
                       'landscape.mp4',150,1000,12,'2026-12-01T00:00:00Z')"""
        )
        self.db.execute(
            """INSERT INTO render_jobs
               (id, day, slot, angle, topic_key, title, subtitle, payload, created_at, updated_at)
               VALUES ('job-1','2026-12-01',0,'angle','topic','title','subtitle','{}',
                       '2026-12-01T00:00:00Z','2026-12-01T00:00:00Z')"""
        )
        for migration in ("0003_scheduled_slots.sql", "0004_schema_parity.sql"):
            self.db.executescript((ROOT / "migrations" / migration).read_text(encoding="utf-8"))
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM videos").fetchone()[0], 1)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM render_jobs").fetchone()[0], 1)


if __name__ == "__main__":
    unittest.main()
