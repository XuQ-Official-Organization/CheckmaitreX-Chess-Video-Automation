import assert from "node:assert/strict";
import test from "node:test";

import { candidateSchedules, isScheduledPublishingEnabled, workflowDispatchInputs } from "../src/schedule.ts";

test("backup dispatch preserves the Manila date for the 6 AM slot", () => {
  // 2026-12-02 06:30 in Manila; slot 0 was due at 06:00.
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
  // 2026-12-02 06:10 in Manila; only 10 minutes have elapsed.
  const now = new Date("2026-12-01T22:10:00.000Z");
  assert.deepEqual(candidateSchedules(now, 20), []);
});

test("backup scheduler does not recover a slot beyond the recovery window", () => {
  // 2026-12-02 10:00 in Manila; the 6 AM slot is four hours old.
  const now = new Date("2026-12-02T02:00:00.000Z");
  assert.deepEqual(candidateSchedules(now, 15), []);
});

test("backup scheduler preserves the Manila date for the midnight slot", () => {
  // 2026-12-02 00:30 in Manila; its UTC instant belongs to the prior date.
  const now = new Date("2026-12-01T16:30:00.000Z");
  const candidates = candidateSchedules(now, 15);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].slot, 3);
  assert.equal(candidates[0].scheduleDate, "2026-12-02");
  assert.equal(candidates[0].targetUtcMs, Date.parse("2026-12-01T16:00:00.000Z"));
});

test("backup scheduler resolves the noon slot independently", () => {
  const noon = candidateSchedules(new Date("2026-12-02T04:30:00.000Z"), 15);
  assert.deepEqual(noon.map(({ slot, scheduleDate }) => ({ slot, scheduleDate })), [
    { slot: 1, scheduleDate: "2026-12-02" },
  ]);
});

test("backup scheduler resolves the 6 PM slot independently", () => {
  const evening = candidateSchedules(new Date("2026-12-02T10:30:00.000Z"), 15);
  assert.deepEqual(evening.map(({ slot, scheduleDate }) => ({ slot, scheduleDate })), [
    { slot: 2, scheduleDate: "2026-12-02" },
  ]);
});

test("scheduled publishing requires both enablement and explicit owner approval", () => {
  assert.equal(isScheduledPublishingEnabled(undefined, undefined), false);
  assert.equal(isScheduledPublishingEnabled("true", undefined), false);
  assert.equal(isScheduledPublishingEnabled(undefined, "true"), false);
  assert.equal(isScheduledPublishingEnabled("false", "true"), false);
  assert.equal(isScheduledPublishingEnabled("true", "false"), false);
  assert.equal(isScheduledPublishingEnabled("TRUE", "true"), false);
  assert.equal(isScheduledPublishingEnabled("true", "true"), true);
});
