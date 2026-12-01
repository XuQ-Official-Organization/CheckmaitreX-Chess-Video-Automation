export interface SlotSchedule {
  slot: number;
  hourManila: number;
  minuteManila: number;
}

export interface SlotCandidate {
  slot: number;
  targetUtcMs: number;
  scheduleDate: string;
  key: string;
}

const SLOTS: SlotSchedule[] = [
  { slot: 0, hourManila: 6, minuteManila: 0 },
  { slot: 1, hourManila: 12, minuteManila: 0 },
  { slot: 2, hourManila: 18, minuteManila: 0 },
  { slot: 3, hourManila: 0, minuteManila: 0 },
];

const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const MAX_RECOVERY_AGE_MS = 3.5 * 60 * 60 * 1000;

function manilaDateParts(now: Date) {
  const local = new Date(now.getTime() + MANILA_OFFSET_MS);
  const date = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()),
  );
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
  };
}

function scheduledUtcMs(
  date: { year: number; month: number; day: number },
  slot: SlotSchedule,
): number {
  return Date.UTC(
    date.year,
    date.month,
    date.day,
    slot.hourManila - 8,
    slot.minuteManila,
  );
}

/** Resolve missed slots using the original Manila calendar date. */
export function candidateSchedules(now: Date, graceMinutes: number): SlotCandidate[] {
  const candidates: SlotCandidate[] = [];
  const date = manilaDateParts(now);
  const scheduleDate = [
    date.year,
    String(date.month + 1).padStart(2, "0"),
    String(date.day).padStart(2, "0"),
  ].join("-");

  for (const slot of SLOTS) {
    const targetUtcMs = scheduledUtcMs(date, slot);
    const elapsedMs = now.getTime() - targetUtcMs;
    if (
      elapsedMs >= graceMinutes * 60 * 1000 &&
      elapsedMs <= MAX_RECOVERY_AGE_MS
    ) {
      candidates.push({
        slot: slot.slot,
        targetUtcMs,
        scheduleDate,
        key: `${scheduleDate}:slot-${slot.slot}`,
      });
    }
  }
  return candidates;
}

/** Inputs for the existing renderer workflow; never drop the scheduled date. */
export function workflowDispatchInputs(candidate: Pick<SlotCandidate, "slot" | "scheduleDate">) {
  return {
    slot: String(candidate.slot),
    day: candidate.scheduleDate,
  };
}

/** Fail closed unless the owner explicitly enables scheduled publishing. */
export function isScheduledPublishingEnabled(
  enabled: string | undefined,
  approval: string | undefined,
): boolean {
  return enabled === "true" && approval === "true";
}
