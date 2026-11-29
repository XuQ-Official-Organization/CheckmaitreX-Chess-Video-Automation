/**
 * No topic list. The model picks any chess story it wants, every run, forever.
 * What rotates is the TYPE of story, so four daily videos never feel the same.
 */
export type AngleId = "history" | "legend" | "biography" | "fiction";
export interface Angle { id: AngleId; label: string; direction: string; }
export const ANGLES: Angle[] = [
  { id: "history", label: "Real chess history", direction: "A true, verifiable moment from chess history. Real people, real events, real stakes. Do not invent facts." },
  { id: "legend", label: "Legend and folklore", direction: "A chess legend, myth, or disputed story. Make clear in the telling that it is a legend, not established fact." },
  { id: "biography", label: "A player's story", direction: "One player's arc — rise, crisis, turning point. Focus on the human being, not on moves or openings." },
  { id: "fiction", label: "Fictional story", direction: "An original fictional chess story. Invented characters, real emotional stakes. Do not name real people." },
];
export function pickAngle(slot: number): Angle { return ANGLES[Math.abs(slot) % ANGLES.length]; }
const ERAS = ["the 1850s Romantic era","the 1920s hypermodern revolution","the 1950s Soviet school","the 1970s Fischer era","the 1990s Kasparov era","the modern engine era"];
const PLACES = ["a smoke-filled café in Vienna","a cold hall in Moscow","a seaside tournament in Hastings","a crowded club in Buenos Aires","a quiet library in Reykjavik","a hotel ballroom in New York"];
const ANGLES_OF_VIEW = ["tell it from the loser's side","tell it from a spectator's side","tell it from the winner's side, years later","tell it in reverse, starting from the ending","tell it through one object — a clock, a chair, a letter"];
const DIMENSIONS: Array<(n: number) => string> = [
  (n) => `Set it in ${ERAS[n % ERAS.length]}.`,
  (n) => `Set it in ${PLACES[n % PLACES.length]}.`,
  (n) => `And ${ANGLES_OF_VIEW[n % ANGLES_OF_VIEW.length]}.`,
  () => "Anchor it on a single decisive moment.",
  () => "Anchor it on one person's decision.",
  () => "Anchor it on a promise someone made.",
  () => "Anchor it on a mistake nobody expected.",
  () => "Anchor it on a silence in the room.",
];
export function noveltySeed(dayIndex: number, slot: number): string {
  const n = Math.abs(dayIndex * 4 + slot);
  return DIMENSIONS[n % DIMENSIONS.length](n);
}
