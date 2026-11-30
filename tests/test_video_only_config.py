import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class VideoOnlyIsolationTests(unittest.TestCase):
    def test_schema_is_additive_and_has_no_social_tables(self):
        schema = (ROOT / "schema.sql").read_text(encoding="utf-8").lower()
        self.assertNotIn("drop table", schema)
        self.assertIn("create table if not exists videos", schema)
        self.assertIn("create table if not exists render_jobs", schema)
        self.assertNotIn("create table if not exists posts", schema)
        self.assertNotIn("create table if not exists social_accounts", schema)
        self.assertIn("unique index if not exists idx_render_jobs_day_slot", schema)
        self.assertIn("unique index if not exists idx_videos_day_slot", schema)

    def test_package_scripts_cannot_target_production_or_deploy(self):
        package = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
        scripts = package.get("scripts", {})
        self.assertNotIn("deploy", scripts)
        self.assertNotIn("db:init", scripts)
        self.assertEqual(
            scripts.get("db:init:local"),
            "wrangler d1 execute checkmaitrex-media-video-automation-db --local --file=./schema.sql",
        )
        self.assertFalse(any("--remote" in command for command in scripts.values()))

    def test_worker_configuration_is_separate_and_bound_to_dedicated_resources(self):
        config = (ROOT / "wrangler.jsonc").read_text(encoding="utf-8")
        self.assertIn('"name": "checkmaitrex-media-video-automation"', config)
        self.assertIn('"database_name": "checkmaitrex-media-video-automation-db"', config)
        self.assertIn('"database_id": "1671ea67-9b21-494f-a87c-88460b22fe9f"', config)
        self.assertIn('"binding": "AI"', config)
        self.assertIn('"binding": "DB"', config)
        self.assertNotIn('"database_name": "chess-video-db"', config)
        self.assertNotIn("REQUIRES_APPROVED_VIDEO_ONLY_D1_DATABASE", config)


    def test_video_delivery_uses_permanent_release_assets(self):
        workflow = (ROOT / ".github/workflows/render-video-only.yml").read_text(encoding="utf-8")
        self.assertIn("contents: write", workflow)
        self.assertIn("gh release create", workflow)
        self.assertIn("gh release upload", workflow)
        self.assertIn("releases/download/$RELEASE_TAG", workflow)
        self.assertIn("retention-days: 90", workflow)
        self.assertIn("artifactRunUrl", workflow)


if __name__ == "__main__":
    unittest.main()
