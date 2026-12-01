import assert from "node:assert/strict";
import test from "node:test";

import { DAILY_SCHEDULE_SLOTS, isValidScheduleSlot } from "../src/schedule.ts";

test("daily editorial slots map to the four Manila publication times", () => {
  assert.deepEqual(
    DAILY_SCHEDULE_SLOTS.map(({ slot, time, label }) => ({ slot, time, label })),
    [
      { slot: 0, time: "06:00", label: "Opening Feature" },
      { slot: 1, time: "12:00", label: "Human Decision" },
      { slot: 2, time: "18:00", label: "Board Turning Point" },
      { slot: 3, time: "00:00", label: "Midnight Feature" },
    ],
  );
});

test("only integer slots zero through three are accepted", () => {
  for (const slot of [0, 1, 2, 3]) assert.equal(isValidScheduleSlot(slot), true);
  for (const slot of [-1, 4, 1.5, "3", null, undefined]) {
    assert.equal(isValidScheduleSlot(slot), false);
  }
});
