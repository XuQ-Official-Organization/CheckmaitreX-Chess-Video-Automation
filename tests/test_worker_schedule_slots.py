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


if __name__ == "__main__":
    unittest.main()
