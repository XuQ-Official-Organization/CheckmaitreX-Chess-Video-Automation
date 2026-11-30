import unittest
from datetime import datetime
from zoneinfo import ZoneInfo

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")


class RenderTriggerRoutingTests(unittest.TestCase):
    def test_delayed_old_schedule_wakeup_routes_to_current_morning_slot(self):
        slot, skip = resolve_slot("schedule", "5 10 * * *", "", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))
        self.assertEqual(slot, 0)
        self.assertEqual(skip, "")

    def test_on_time_evening_wakeup_routes_to_evening_slot(self):
        slot, skip = resolve_slot("schedule", "5 22 * * *", "", datetime(2026, 12, 1, 18, 5, tzinfo=MANILA))
        self.assertEqual(slot, 2)
        self.assertEqual(skip, "")

    def test_midnight_wakeup_routes_to_midnight_slot(self):
        slot, skip = resolve_slot("schedule", "5 4 * * *", "", datetime(2026, 12, 2, 0, 10, tzinfo=MANILA))
        self.assertEqual(slot, 3)
        self.assertEqual(skip, "")

    def test_trigger_outside_recovery_window_is_skipped(self):
        slot, skip = resolve_slot("schedule", "5 22 * * *", "", datetime(2026, 12, 1, 10, 0, tzinfo=MANILA))
        self.assertIsNone(slot)
        self.assertEqual(skip, "stale_schedule")

    def test_manual_dispatch_keeps_selected_slot(self):
        slot, skip = resolve_slot("workflow_dispatch", "", "2", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))
        self.assertEqual(slot, 2)
        self.assertEqual(skip, "")

    def test_unknown_cron_fails_closed(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "0 0 * * *", "", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))


if __name__ == "__main__":
    unittest.main()
