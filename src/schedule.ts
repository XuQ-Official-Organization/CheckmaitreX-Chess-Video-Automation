export const DAILY_SCHEDULE_SLOTS = [
  { slot: 0, time: "06:00", label: "Opening Feature" },
  { slot: 1, time: "12:00", label: "Human Decision" },
  { slot: 2, time: "18:00", label: "Board Turning Point" },
  { slot: 3, time: "00:00", label: "Midnight Feature" },
] as const;

export type ScheduleSlot = (typeof DAILY_SCHEDULE_SLOTS)[number]["slot"];

export function isValidScheduleSlot(value: unknown): value is ScheduleSlot {
  return typeof value === "number"
    && Number.isInteger(value)
    && value >= 0
    && value < DAILY_SCHEDULE_SLOTS.length;
}
