import unittest
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from scripts.resolve_render_slot import resolve_slot

MANILA = ZoneInfo("Asia/Manila")
WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "render.yml"
RECOVERY_WORKFLOW = Path(__file__).resolve().parents[1] / ".github" / "workflows" / "recover-failed-render.yml"


class RenderTriggerRoutingTests(unittest.TestCase):
    def test_delayed_six_am_schedule_routes_to_slot_zero(self):
        self.assertEqual(resolve_slot("schedule", "0 22 * * *", "", datetime(2026, 12, 1, 6, 8, tzinfo=MANILA)), (0, "2026-12-01", ""))

    def test_noon_schedule_routes_to_slot_one(self):
        self.assertEqual(resolve_slot("schedule", "0 4 * * *", "", datetime(2026, 12, 1, 12, 8, tzinfo=MANILA)), (1, "2026-12-01", ""))

    def test_six_pm_schedule_routes_to_slot_two(self):
        self.assertEqual(resolve_slot("schedule", "0 10 * * *", "", datetime(2026, 12, 1, 18, 8, tzinfo=MANILA)), (2, "2026-12-01", ""))

    def test_midnight_schedule_routes_to_slot_three_and_keeps_day(self):
        self.assertEqual(resolve_slot("schedule", "0 16 * * *", "", datetime(2026, 12, 2, 0, 8, tzinfo=MANILA)), (3, "2026-12-02", ""))

    def test_trigger_outside_recovery_window_is_skipped(self):
        self.assertEqual(resolve_slot("schedule", "0 22 * * *", "", datetime(2026, 12, 1, 10, 0, tzinfo=MANILA)), (None, "", "stale_schedule"))

    def test_manual_dispatch_preserves_selected_slot_and_original_day(self):
        self.assertEqual(resolve_slot("workflow_dispatch", "", "3", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA)), (3, "2026-12-01", ""))

    def test_unknown_cron_fails_closed(self):
        with self.assertRaises(ValueError):
            resolve_slot("schedule", "0 0 * * *", "", datetime(2026, 12, 1, 7, 8, tzinfo=MANILA))


class RenderWorkflowWiringTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workflow = WORKFLOW.read_text(encoding="utf-8")

    def test_unresolved_slot_prevents_render_job(self):
        self.assertIn("if: needs.resolve.outputs.slot != ''", self.workflow)
        self.assertIn("SLOT: ${{ needs.resolve.outputs.slot }}", self.workflow)

    def test_render_requires_main_and_resolved_slot(self):
        self.assertIn("if: needs.resolve.outputs.slot != '' && github.ref == 'refs/heads/main'", self.workflow)
        self.assertNotIn("vars.ENABLE_SCHEDULED_PUBLISHING", self.workflow)

    def test_recovery_runs_for_failed_scheduled_slots_without_optional_gate(self):
        recovery = RECOVERY_WORKFLOW.read_text(encoding="utf-8")
        self.assertNotIn("vars.ENABLE_SCHEDULED_PUBLISHING", recovery)
        self.assertIn("github.event.workflow_run.conclusion != 'success'", recovery)
        self.assertIn('POST "$WORKER_URL/api/recovery/claim"', recovery)
        self.assertIn('gh workflow run render.yml', recovery)

    def test_concurrency_uses_original_day_and_slot(self):
        self.assertIn("group: render-slot-${{ needs.resolve.outputs.day }}-${{ needs.resolve.outputs.slot }}", self.workflow)

    def test_four_crons_are_the_manila_slots(self):
        for cron in ('"0 22 * * *"', '"0 4 * * *"', '"0 10 * * *"', '"0 16 * * *"'):
            self.assertIn(f"- cron: {cron}", self.workflow)


if __name__ == "__main__":
    unittest.main()
