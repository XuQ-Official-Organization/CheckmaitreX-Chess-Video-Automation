import os
import unittest
from unittest.mock import patch

from render.publish import selected_publishers, x_publishing_enabled


class PublisherScopeTests(unittest.TestCase):
    def test_facebook_only_scope_selects_only_facebook(self):
        with patch.dict(os.environ, {"PUBLISH_ONLY": "facebook"}):
            self.assertEqual(list(selected_publishers()), ["facebook"])

    def test_all_scope_preserves_existing_multi_platform_behavior(self):
        with patch.dict(os.environ, {"PUBLISH_ONLY": "all"}):
            self.assertEqual(
                list(selected_publishers()),
                ["facebook", "tiktok", "x", "youtube"],
            )

    def test_x_publishing_is_disabled_by_default(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(x_publishing_enabled())

    def test_x_publishing_requires_explicit_true_flag(self):
        with patch.dict(os.environ, {"X_PUBLISH_ENABLED": "false"}):
            self.assertFalse(x_publishing_enabled())
        with patch.dict(os.environ, {"X_PUBLISH_ENABLED": "true"}):
            self.assertTrue(x_publishing_enabled())

    def test_invalid_scope_fails_closed(self):
        with patch.dict(os.environ, {"PUBLISH_ONLY": "unknown"}):
            with self.assertRaises(RuntimeError):
                selected_publishers()


if __name__ == "__main__":
    unittest.main()
