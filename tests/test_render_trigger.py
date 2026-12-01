import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")
WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "render.yml"
RECOVERY_WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "recover-failed-render.yml"


class RenderTriggerRoutingTests(unittest.TestCase):
    def test_delayed_noon_schedule_wakeup_routes_to_noon_slot(self):
        slot, day, skip = resolve_slot("schedule", "0 4 * * *", "", datetime(2026, 12, 1, 12, 8, tzinfo=MANILA))
        self.assertEqual((slot, day, skip), (0, "2026-12-01", ""))

    def test_on_time_six_pm_wakeup_routes_to_evening_slot(self):
        slot, day, skip = resolve_slot("schedule", "0 10 * * *", "", datetime(2026, 12, 1, 18, 10, tzinfo=MANILA))
        self.assertEqual((slot, day, skip), (1, "2026-12-01", ""))

    def test_nine_pm_wakeup_routes_to_night_slot(self):
        slot, day, skip = resolve_slot("schedule", "0 13 * * *", "", datetime(2026, 12, 1, 21, 10, tzinfo=MANILA))
        self.assertEqual((slot, day, skip), (2, "2026-12-01", ""))

    def test_trigger_outside_recovery_window_is_skipped(self):
        slot, day, skip = resolve_slot("schedule", "0 4 * * *", "", datetime(2026, 12, 1, 16, 0, tzinfo=MANILA))
        self.assertEqual((slot, day, skip), (None, "", "stale_schedule"))

    def test_manual_dispatch_keeps_selected_slot_and_original_day(self):
        slot, day, skip = resolve_slot("workflow_dispatch", "", "2", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))
        self.assertEqual((slot, day, skip), (2, "2026-12-01", ""))

    def test_unknown_cron_fails_closed(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "0 0 * * *", "", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))


class RenderWorkflowWiringTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_stale_or_unresolved_slot_prevents_render_job(self):
        self.assertIn("if: needs.resolve.outputs.slot != ''", self.workflow)
        self.assertIn("SLOT: ${{ needs.resolve.outputs.slot }}", self.workflow)

    def test_production_render_job_only_runs_from_main_and_after_activation(self):
        self.assertIn("github.ref == 'refs/heads/main'", self.workflow)
        self.assertIn("vars.ENABLE_SCHEDULED_PUBLISHING == 'true'", self.workflow)

    def test_recovery_dispatch_is_paused_until_activation(self):
        recovery = RECOVERY_WORKFLOW.read_text(encoding="utf-8")
        self.assertIn("vars.ENABLE_SCHEDULED_PUBLISHING == 'true'", recovery)

    def test_concurrency_is_keyed_by_original_day_and_slot(self):
        self.assertIn("group: render-slot-${{ needs.resolve.outputs.day }}-${{ needs.resolve.outputs.slot }}", self.workflow)

    def test_three_configured_cron_expressions_match_manila_slots(self):
        for cron in ('"0 4 * * *"', '"0 10 * * *"', '"0 13 * * *"'):
            self.assertIn(f"- cron: {cron}", self.workflow)
        self.assertNotIn('"5 22 * * *"', self.workflow)
        self.assertNotIn('"5 16 * * *"', self.workflow)


if __name__ == "__main__":
    unittest.main()
