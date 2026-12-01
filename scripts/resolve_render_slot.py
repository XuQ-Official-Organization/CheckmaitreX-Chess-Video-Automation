#!/usr/bin/env python3
"""Resolve a render trigger to a due Manila slot and preserve its schedule date."""
from __future__ import annotations
import argparse
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

MANILA = ZoneInfo("Asia/Manila")
SCHEDULES = {0: (6, 5), 1: (12, 5), 2: (18, 5), 3: (0, 5)}
KNOWN_CRONS = {"5 22 * * *", "5 4 * * *", "5 10 * * *", "5 16 * * *"}
RECOVERY_WINDOW = timedelta(hours=3, minutes=30)

def resolve_slot(event_name: str, schedule: str, manual_slot: str, now: datetime) -> tuple[int | None, str, str]:
    if now.tzinfo is None:
        raise ValueError("now must be timezone-aware")
    if event_name == "workflow_dispatch":
        if manual_slot not in {"0", "1", "2", "3"}:
            raise ValueError("Manual dispatch requires slot 0, 1, 2, or 3")
        return int(manual_slot), now.astimezone(MANILA).date().isoformat(), ""
    if event_name != "schedule":
        raise ValueError(f"Unsupported event type: {event_name}")
    if schedule not in KNOWN_CRONS:
        raise ValueError(f"Unknown scheduled event: {schedule!r}")
    local_now = now.astimezone(MANILA)
    candidates: list[tuple[datetime, int]] = []
    for day_offset in (0, 1):
        day = (local_now - timedelta(days=day_offset)).date()
        for slot, (hour, minute) in SCHEDULES.items():
            target = datetime(day.year, day.month, day.day, hour, minute, tzinfo=MANILA)
            if target <= local_now:
                candidates.append((target, slot))
    if not candidates:
        return None, "", "stale_schedule"
    target, slot = max(candidates, key=lambda item: item[0])
    if local_now - target > RECOVERY_WINDOW:
        return None, "", "stale_schedule"
    return slot, target.date().isoformat(), ""

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--event-name", default="schedule")
    parser.add_argument("--schedule", default="")
    parser.add_argument("--manual-slot", default="")
    args = parser.parse_args()
    slot, day, skip = resolve_slot(args.event_name, args.schedule, args.manual_slot, datetime.now(MANILA))
    import os
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        if slot is not None:
            output.write(f"slot={slot}\\n")
            output.write(f"day={day}\\n")
            print(f"Resolved Manila schedule {day}, slot {slot}.")
        else:
            output.write(f"skip={skip}\\n")
            print("No publishing slot is inside the recovery window; skipping safely.")

if __name__ == "__main__":
    main()
