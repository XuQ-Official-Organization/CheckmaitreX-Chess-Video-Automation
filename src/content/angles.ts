/**
 * CHECKMAÎTRÉX MEDIA — fixed seven-day editorial programme.
 * The weekday determines the editorial desk; each daily slot varies the story within that desk.
 */
export type AngleId =
  | "chess-chronicles"
  | "chess-psychology"
  | "chess-legends"
  | "chess-mysteries"
  | "chess-universe"
  | "chronicles-special"
  | "chess-spotlight";

export interface Angle { id: AngleId; label: string; direction: string; }

export const ANGLES: Angle[] = [
  {
    id: "chess-chronicles",
    label: "Chess Chronicles",
    direction: "Monday: stories of legendary games, rivalries, and historic moments. Explain the context and turning points. Keep historical claims factual and distinguish evidence from interpretation.",
  },
  {
    id: "chess-psychology",
    label: "Chess Psychology",
    direction: "Tuesday: the human mind, decision-making, pressure, emotion, concentration, risk, and strategic behavior. Explain psychological ideas accurately. Do not diagnose real people or invent private thoughts.",
  },
  {
    id: "chess-legends",
    label: "Chess Legends",
    direction: "Wednesday: biographies of chess personalities, including formative years, achievements, obstacles, playing style, influence, and legacy. Do not invent dates, quotations, or achievements.",
  },
  {
    id: "chess-mysteries",
    label: "Chess Mysteries",
    direction: "Thursday: unexpected moves, extraordinary positions, famous blunders, disputed interpretations, and surprising outcomes. Explain the chess logic and do not manufacture mysteries.",
  },
  {
    id: "chess-universe",
    label: "Chess Universe",
    direction: "Friday: chess culture, international developments, events, institutions, and communities. Current developments require dated, verifiable source material; without it, choose an enduring culture or community story, not breaking news.",
  },
  {
    id: "chronicles-special",
    label: "Chess Chronicles: Special Edition",
    direction: "Saturday: a deeper cinematic documentary or exceptional chess story with a strong narrative arc, historical context, human stakes, and clear explanation of decisive chess ideas.",
  },
  {
    id: "chess-spotlight",
    label: "Chess Spotlight",
    direction: "Sunday: weekly highlights, remarkable discoveries, and special editorial features. Do not claim something happened this week without dated source material.",
  },
];

const SLOT_ASSIGNMENTS = [
  { label: "Opening Feature", direction: "Open with a clear hook and establish the daily theme through one accessible chess story." },
  { label: "Human Decision", direction: "Focus on the decision-making, pressure, psychology, and human choices behind the daily theme. Do not diagnose real people or invent private thoughts." },
  { label: "Board Turning Point", direction: "Explain one decisive chess position, idea, or turning point connected to the daily theme. Keep every move legal and the explanation understandable." },
  { label: "Midnight Feature", direction: "Close the Manila calendar day with a memorable chess story, reflection, or surprising idea connected to the daily theme." },
] as const;

/** day is the YYYY-MM-DD editorial date in Manila time; slot is 0–3. */
export function pickAngle(day: string, slot = 0): Angle {
  if (day.length !== 10 || day[4] !== "-" || day[7] !== "-" || !Number.isInteger(Number(day.slice(0, 4))) || !Number.isInteger(Number(day.slice(5, 7))) || !Number.isInteger(Number(day.slice(8, 10)))) {
    throw new Error("Editorial day must use YYYY-MM-DD format");
  }
  const date = new Date(day + "T00:00:00Z");
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) {
    throw new Error("Invalid editorial date");
  }
  if (!Number.isInteger(slot) || slot < 0 || slot > 3) {
    throw new Error("Editorial slot must be 0, 1, 2 or 3");
  }
  const weekday = date.getUTCDay();
  const base = ANGLES[weekday === 0 ? 6 : weekday - 1];
  const assignment = SLOT_ASSIGNMENTS[slot];
  return {
    ...base,
    label: `${base.label} — ${assignment.label}`,
    direction: `${base.direction}\nSLOT ASSIGNMENT: ${assignment.direction}`,
  };
}

const ERAS = ["the 1850s Romantic era", "the 1920s hypermodern revolution", "the 1950s Soviet school", "the 1970s Fischer era", "the 1990s Kasparov era", "the modern engine era"];
const PLACES = ["a café in Vienna", "a hall in Moscow", "a tournament in Hastings", "a chess club in Buenos Aires", "a library in Reykjavik", "a ballroom in New York"];
const ANGLES_OF_VIEW = ["from the loser's side", "from a spectator's side", "from the winner's side years later", "in reverse, starting from the ending", "through one object: a clock, a chair, or a letter"];
const DIMENSIONS: Array<(n: number) => string> = [
  (n) => `Set it in ${ERAS[n % ERAS.length]}.`,
  (n) => `Set it in ${PLACES[n % PLACES.length]}.`,
  (n) => `Tell it ${ANGLES_OF_VIEW[n % ANGLES_OF_VIEW.length]}.`,
  () => "Anchor it on a single decisive moment.",
  () => "Anchor it on one person's decision.",
  () => "Anchor it on a promise someone made.",
  () => "Anchor it on a mistake nobody expected.",
  () => "Anchor it on a silence in the room.",
];

export function noveltySeed(dayIndex: number, slot: number): string {
  const n = Math.abs(dayIndex * 4 + slot);
  return `${DIMENSIONS[n % DIMENSIONS.length](n)} Schedule edition ${dayIndex}-${slot}.`;
}
