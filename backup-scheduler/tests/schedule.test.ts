import assert from "node:assert/strict";
import test from "node:test";

import { candidateSchedules, workflowDispatchInputs } from "../src/schedule.ts";

test("backup dispatch preserves the Manila date for the missed slot", () => {
  // 2026-12-02 06:30 in Manila; slot 0 was due at 06:05.
  const now = new Date("2026-12-01T22:30:00.000Z");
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
  // 2026-12-02 06:20 in Manila; only 15 minutes have elapsed.
  const now = new Date("2026-12-01T22:20:00.000Z");
  assert.deepEqual(candidateSchedules(now, 20), []);
});

test("backup scheduler does not recover a slot beyond the recovery window", () => {
  // 2026-12-02 10:00 in Manila; slot 0 is almost four hours old.
  const now = new Date("2026-12-02T02:00:00.000Z");
  assert.deepEqual(candidateSchedules(now, 15), []);
});

test("backup scheduler preserves the Manila date across the midnight slot", () => {
  const now = new Date("2026-12-01T16:30:00.000Z");
  const candidates = candidateSchedules(now, 15);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].slot, 3);
  assert.equal(candidates[0].scheduleDate, "2026-12-02");
  assert.equal(candidates[0].targetUtcMs, Date.parse("2026-12-01T16:05:00.000Z"));
});

test("backup scheduler resolves noon and evening slots independently", () => {
  const noon = candidateSchedules(new Date("2026-12-02T04:30:00.000Z"), 15);
  const evening = candidateSchedules(new Date("2026-12-02T10:30:00.000Z"), 15);
  assert.deepEqual(noon.map(({ slot, scheduleDate }) => ({ slot, scheduleDate })), [
    { slot: 1, scheduleDate: "2026-12-02" },
  ]);
  assert.deepEqual(evening.map(({ slot, scheduleDate }) => ({ slot, scheduleDate })), [
    { slot: 2, scheduleDate: "2026-12-02" },
  ]);
});
