from datetime import datetime
from zoneinfo import ZoneInfo
import unittest

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")


class ResolveRenderSlotTests(unittest.TestCase):
    def test_noon_slot_keeps_its_manila_date(self):
        now = datetime(2026, 12, 2, 12, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 4 * * *", "", now), (0, "2026-12-02", ""))

    def test_evening_slot_maps_to_six_pm(self):
        now = datetime(2026, 12, 2, 18, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 10 * * *", "", now), (1, "2026-12-02", ""))

    def test_nine_pm_slot_keeps_its_manila_date(self):
        now = datetime(2026, 12, 2, 21, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 13 * * *", "", now), (2, "2026-12-02", ""))

    def test_expired_slot_is_skipped(self):
        now = datetime(2026, 12, 2, 16, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 4 * * *", "", now), (None, "", "stale_schedule"))

    def test_manual_dispatch_uses_current_manila_date(self):
        now = datetime(2026, 12, 2, 13, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("workflow_dispatch", "", "2", now), (2, "2026-12-02", ""))

    def test_manual_dispatch_rejects_removed_fourth_slot(self):
        now = datetime(2026, 12, 2, 13, 0, tzinfo=MANILA)
        with self.assertRaises(ValueError):
            resolve_slot("workflow_dispatch", "", "3", now)

    def test_naive_datetime_is_rejected(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "0 4 * * *", "", datetime(2026, 12, 2, 7, 0))


if __name__ == "__main__":
    unittest.main()
