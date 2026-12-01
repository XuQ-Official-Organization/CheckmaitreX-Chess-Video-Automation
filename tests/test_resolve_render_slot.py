from datetime import datetime
from zoneinfo import ZoneInfo
import unittest

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")

class ResolveRenderSlotTests(unittest.TestCase):
    def test_midnight_slot_keeps_its_manila_date(self):
        now = datetime(2026, 12, 2, 1, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "5 16 * * *", "", now), (3, "2026-12-02", ""))

    def test_delayed_morning_slot_keeps_original_day(self):
        now = datetime(2026, 12, 2, 7, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "5 22 * * *", "", now), (0, "2026-12-02", ""))

    def test_expired_slot_is_skipped(self):
        now = datetime(2026, 12, 2, 10, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "5 22 * * *", "", now), (None, "", "stale_schedule"))

    def test_manual_dispatch_uses_current_manila_date(self):
        now = datetime(2026, 12, 2, 13, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("workflow_dispatch", "", "2", now), (2, "2026-12-02", ""))

    def test_naive_datetime_is_rejected(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "5 22 * * *", "", datetime(2026, 12, 2, 7, 0))

if __name__ == "__main__":
    unittest.main()
