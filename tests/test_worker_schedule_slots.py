from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]


class WorkerScheduleSlotTests(unittest.TestCase):
    def test_worker_uses_the_shared_four_slot_definition(self):
        source = (ROOT / "src" / "index.ts").read_text(encoding="utf-8")
        self.assertIn('import { DAILY_SCHEDULE_SLOTS, isValidScheduleSlot } from "./schedule";', source)
        self.assertIn("const scheduleTimes = DAILY_SCHEDULE_SLOTS.map((entry) => entry.time);", source)
        self.assertIn("WHERE slot BETWEEN 0 AND 3", source)
        self.assertIn("LIMIT 4", source)
        self.assertEqual(source.count("!isValidScheduleSlot(slot)"), 2)

    def test_job_creation_validates_slot_before_database_writes(self):
        source = (ROOT / "src" / "jobs.ts").read_text(encoding="utf-8")
        validation = 'if (!isValidScheduleSlot(slot)) throw new Error("slot must be 0, 1, 2 or 3");'
        self.assertIn(validation, source)
        self.assertLess(source.index(validation), source.index("INSERT INTO scheduled_slots"))


    def test_failed_render_recovery_does_not_depend_on_optional_repo_variable(self):
        workflow = (ROOT / ".github" / "workflows" / "recover-failed-render.yml").read_text(encoding="utf-8")
        self.assertNotIn("vars.ENABLE_SCHEDULED_PUBLISHING", workflow)
        self.assertIn("github.event.workflow_run.conclusion != 'success'", workflow)
        self.assertIn('POST "$WORKER_URL/api/recovery/claim"', workflow)

    def test_worker_http_errors_are_printed_before_the_job_fails(self):
        workflow = (ROOT / ".github" / "workflows" / "render.yml").read_text(encoding="utf-8")
        self.assertIn('HTTP_STATUS=$(curl -sS -X POST "$WORKER_URL/api/jobs?slot=$SLOT&day=$SCHEDULED_DAY"', workflow)
        self.assertIn("Worker request failed with HTTP", workflow)
        self.assertIn("jq . job.json >&2", workflow)


if __name__ == "__main__":
    unittest.main()
