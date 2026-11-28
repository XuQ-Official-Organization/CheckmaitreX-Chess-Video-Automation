/**
 * There is no topic list. The model picks any chess-related subject it wants,
 * every run, forever.
 *
 * What rotates is the ANGLE — the shape and narrative direction of the video.
 * That is what keeps the three daily videos from feeling like the same video
 * three times, without constraining what the subject can be.
 */

export type AngleId = "concept" | "position" | "story";

export interface Angle {
  id: AngleId;
  label: string;
  /** How the position data must be shaped. */
  shape: string;
  /** How the narration should be built. */
  direction: string;
}

export const ANGLES: Angle[] = [
  {
    id: "concept",
    label: "Concept explainer",
    shape:
      "Start from the initial position: set startFen to null. Use 8 to 24 plies.",
    direction:
      "State the idea in the first 20 seconds, then prove it with the moves. End with when to use it and when not to.",
  },
  {
    id: "position",
    label: "Position study",
    shape:
      "Set startFen to a legal, unfinished FEN (White or Black may be to move) and give the solution as 4 to 8 plies. Do not start from the initial position.",
    direction:
      "Put the viewer inside the position first and ask what they would play. Then reveal and explain the answer.",
  },
  {
    id: "story",
    label: "Story",
    shape:
      "Start from the initial position: set startFen to null. Use 8 to 24 plies.",
    direction:
      "Tell it as a narrative: who, when, what was at stake, the turning point, how it ended.",
  },
];

export function pickAngle(slot: number): Angle {
  return ANGLES[Math.abs(slot) % ANGLES.length];
}

// ---------------------------------------------------------------------------
// Novelty seeds
//
// A rotating constraint that pushes the model somewhere it would not go on its
// own. It is deliberately NOT a category — the model is free to ignore the
// spirit of it as long as the result is chess-related and legal.
// ---------------------------------------------------------------------------

const SQUARES: string[] = (() => {
  const files = "abcdefgh";
  const out: string[] = [];
  for (const file of files) for (let rank = 1; rank <= 8; rank += 1) out.push(`${file}${rank}`);
  return out;
})();

const PIECES = ["pawn", "knight", "bishop", "rook", "queen", "king"];

const ERAS = [
  "the 1850s Romantic era",
  "the 1920s hypermodern revolution",
  "the 1950s Soviet school",
  "the 1970s Fischer era",
  "the 1990s Kasparov era",
  "the modern engine era",
];

const AUDIENCES = [
  "a complete beginner who just learned the rules",
  "a club player stuck at 1200",
  "a tournament player pushing past 1800",
  "someone who only plays blitz online",
];

const DIMENSIONS: Array<(n: number) => string> = [
  (n) => `Anchor it on the square ${SQUARES[n % SQUARES.length]}.`,
  (n) => `Anchor it on the ${PIECES[n % PIECES.length]}.`,
  (n) => `Anchor it in ${ERAS[n % ERAS.length]}.`,
  (n) => `Aim it at ${AUDIENCES[n % AUDIENCES.length]}.`,
  () => `Anchor it on one specific opening family.`,
  () => `Anchor it on one specific endgame material balance.`,
  () => `Anchor it on a single named tactical motif.`,
  () => `Anchor it on one decision a player faces in the first ten moves.`,
];

export function noveltySeed(dayIndex: number, slot: number): string {
  const n = Math.abs(dayIndex * 3 + slot);
  return DIMENSIONS[n % DIMENSIONS.length](n);
}
