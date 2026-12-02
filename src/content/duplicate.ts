export interface ContentSnapshot {
  title: string; subtitle: string; caption?: string; moves?: string[];
  segments?: Array<{ text?: string }>;
}
function normalizeText(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function wordSet(value: string): Set<string> {
  return new Set(normalizeText(value).split(" ").filter((word) => word.length > 2));
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0; for (const word of a) if (b.has(word)) common += 1;
  return common / (a.size + b.size - common);
}
function narration(item: ContentSnapshot): string {
  return (item.segments ?? []).map((segment) => segment.text ?? "").join(" ");
}
function moves(item: ContentSnapshot): string[] {
  return (item.moves ?? []).map(normalizeText).filter(Boolean);
}
/** Compare story substance, not random title suffixes or video identifiers. */
export function findDuplicateContent(candidate: ContentSnapshot, recent: ContentSnapshot[]): string | null {
  const cap = wordSet(candidate.caption ?? `${candidate.title} ${candidate.subtitle}`);
  const words = wordSet(narration(candidate));
  const line = moves(candidate);
  for (const prior of recent) {
    const captionScore = jaccard(cap, wordSet(prior.caption ?? `${prior.title} ${prior.subtitle}`));
    if (captionScore >= 0.94) return `caption similarity ${captionScore.toFixed(2)} with "${prior.title}"`;
    const oldWords = wordSet(narration(prior)), oldLine = moves(prior);
    const narrationScore = jaccard(words, oldWords);
    const moveScore = jaccard(new Set(line), new Set(oldLine));
    const sameLine = line.length > 0 && line.length === oldLine.length && line.every((move, i) => move === oldLine[i]);
    if (sameLine && narrationScore >= 0.72) return `same chess line and repeated narration (${narrationScore.toFixed(2)}) as "${prior.title}"`;
    if (moveScore >= 0.90 && narrationScore >= 0.82) return `chess-line similarity ${moveScore.toFixed(2)} and narration similarity ${narrationScore.toFixed(2)} with "${prior.title}"`;
    if (narrationScore >= 0.94 && moveScore >= 0.70) return `repeated narration (${narrationScore.toFixed(2)}) and overlapping chess line with "${prior.title}"`;
  }
  return null;
}
