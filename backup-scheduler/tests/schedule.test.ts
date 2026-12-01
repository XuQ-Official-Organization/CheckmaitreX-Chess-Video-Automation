import assert from "node:assert/strict";
import test from "node:test";

import { candidateSchedules, isScheduledPublishingEnabled, workflowDispatchInputs } from "../src/schedule.ts";

test("backup dispatch preserves the Manila date for the noon slot", () => {
  // 2026-12-02 12:30 in Manila; slot 0 was due at 12:00.
  const now = new Date("2026-12-02T04:30:00.000Z");
  const candidates = candidateSchedules(now, 15);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].slot, 0);
  assert.equal(candidates[0].scheduleDate, "2026-12-02");
  assert.deepEqual(workflowDispatchInputs(candidates[0]), {
    slot: "0",
    day: "2026-12-02",
  });
});

test("backup scheduler respects its grace period", () => {
  // 2026-12-02 12:10 in Manila; only 10 minutes have elapsed.
  const now = new Date("2026-12-02T04:10:00.000Z");
  assert.deepEqual(candidateSchedules(now, 20), []);
});

test("backup scheduler does not recover a slot beyond the recovery window", () => {
  // 2026-12-02 16:00 in Manila; noon slot is four hours old.
  const now = new Date("2026-12-02T08:00:00.000Z");
  assert.deepEqual(candidateSchedules(now, 15), []);
});

test("backup scheduler preserves the Manila date for the 9 PM slot", () => {
  const now = new Date("2026-12-02T14:00:00.000Z");
  const candidates = candidateSchedules(now, 15);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].slot, 2);
  assert.equal(candidates[0].scheduleDate, "2026-12-02");
  assert.equal(candidates[0].targetUtcMs, Date.parse("2026-12-02T13:00:00.000Z"));
});

test("backup scheduler resolves the 6 PM slot independently", () => {
  const evening = candidateSchedules(new Date("2026-12-02T10:30:00.000Z"), 15);
  assert.deepEqual(evening.map(({ slot, scheduleDate }) => ({ slot, scheduleDate })), [
    { slot: 1, scheduleDate: "2026-12-02" },
  ]);
});

test("scheduled publishing gate fails closed unless explicitly true", () => {
  assert.equal(isScheduledPublishingEnabled(undefined), false);
  assert.equal(isScheduledPublishingEnabled("false"), false);
  assert.equal(isScheduledPublishingEnabled("TRUE"), false);
  assert.equal(isScheduledPublishingEnabled("true"), true);
});
