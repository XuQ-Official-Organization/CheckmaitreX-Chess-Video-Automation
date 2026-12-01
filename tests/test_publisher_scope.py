from __future__ import annotations

import ast
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PublisherScopeTests(unittest.TestCase):
    def test_only_facebook_and_youtube_are_active_publishers(self) -> None:
        source = (ROOT / "render" / "publish.py").read_text(encoding="utf-8")
        tree = ast.parse(source)
        registry = next(
            node.value
            for node in tree.body
            if isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "PUBLISHERS" for target in node.targets)
        )
        self.assertIsInstance(registry, ast.Dict)
        keys = [ast.literal_eval(key) for key in registry.keys]
        self.assertEqual(keys, ["facebook", "youtube"])

    def test_tiktok_is_explicitly_paused_in_connect_and_oauth(self) -> None:
        connect = (ROOT / "src" / "connect.ts").read_text(encoding="utf-8")
        oauth = (ROOT / "src" / "oauth.ts").read_text(encoding="utf-8")
        token_refresh = (ROOT / "src" / "token-refresh.ts").read_text(encoding="utf-8")
        self.assertIn('const isPaused = platform.id === "tiktok"', connect)
        self.assertIn("TikTok publishing is paused", oauth)
        self.assertIn('if (row.platform === "tiktok") continue;', token_refresh)

    def test_both_required_platforms_must_be_confirmed(self) -> None:
        worker = (ROOT / "src" / "index.ts").read_text(encoding="utf-8")
        workflow = (ROOT / ".github" / "workflows" / "render.yml").read_text(encoding="utf-8")
        self.assertIn('const requiredPlatforms = ["facebook", "youtube"]', worker)
        self.assertIn("YouTube channel is not connected", workflow)
        self.assertIn("YouTube did not confirm publication", workflow)
        self.assertIn("Facebook did not confirm publication", workflow)


if __name__ == "__main__":
    unittest.main()
