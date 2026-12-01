from datetime import datetime
from zoneinfo import ZoneInfo
import unittest

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")


class ResolveRenderSlotTests(unittest.TestCase):
    def test_six_am_slot(self):
        now = datetime(2026, 12, 2, 6, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 22 * * *", "", now), (0, "2026-12-02", ""))

    def test_noon_slot(self):
        now = datetime(2026, 12, 2, 12, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 4 * * *", "", now), (1, "2026-12-02", ""))

    def test_six_pm_slot(self):
        now = datetime(2026, 12, 2, 18, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 10 * * *", "", now), (2, "2026-12-02", ""))

    def test_midnight_slot_keeps_manila_date(self):
        now = datetime(2026, 12, 2, 0, 30, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 16 * * *", "", now), (3, "2026-12-02", ""))

    def test_midnight_delayed_wakeup_preserves_original_day(self):
        now = datetime(2026, 12, 2, 2, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 16 * * *", "", now), (3, "2026-12-02", ""))

    def test_expired_slot_is_skipped(self):
        now = datetime(2026, 12, 2, 16, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("schedule", "0 22 * * *", "", now), (None, "", "stale_schedule"))

    def test_manual_dispatch_uses_selected_slot_and_manila_date(self):
        now = datetime(2026, 12, 2, 13, 0, tzinfo=MANILA)
        self.assertEqual(resolve_slot("workflow_dispatch", "", "3", now), (3, "2026-12-02", ""))

    def test_manual_dispatch_rejects_out_of_range_slot(self):
        with self.assertRaises(ValueError):
            resolve_slot("workflow_dispatch", "", "4", datetime(2026, 12, 2, 13, 0, tzinfo=MANILA))

    def test_naive_datetime_is_rejected(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "0 22 * * *", "", datetime(2026, 12, 2, 7, 0))


if __name__ == "__main__":
    unittest.main()
