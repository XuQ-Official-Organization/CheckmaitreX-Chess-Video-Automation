export interface ContentSnapshot {
  title: string; subtitle: string; caption?: string; moves?: string[];
  segments?: Array<{ text?: string }>;
}

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "in", "on", "to", "for", "with", "is", "are",
  "how", "why", "what", "your", "you", "it", "that", "this", "from", "at", "by", "as",
  "be", "when", "not", "his", "her", "their", "was", "were", "but", "they", "he", "she",
  "we", "our", "them", "then", "than", "into", "over", "after", "before", "while",
]);

function normalizeText(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function wordSet(value: string): Set<string> {
  return new Set(normalizeText(value).split(" ").filter((word) => word.length > 2 && !STOPWORDS.has(word)));
}
function intersectionSize(a: Set<string>, b: Set<string>): number {
  let common = 0;
  for (const word of a) if (b.has(word)) common += 1;
  return common;
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const common = intersectionSize(a, b);
  return common / (a.size + b.size - common);
}
function overlapCoefficient(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  return intersectionSize(a, b) / Math.min(a.size, b.size);
}
function narration(item: ContentSnapshot): string {
  return (item.segments ?? []).map((segment) => segment.text ?? "").join(" ");
}
function moves(item: ContentSnapshot): string[] {
  return (item.moves ?? []).map(normalizeText).filter(Boolean);
}
function storyText(item: ContentSnapshot): string {
  return [item.title, item.subtitle, item.caption ?? "", narration(item)].join(" ");
}

/**
 * Compare the substance of a story, not just its title. Multiple independent
 * signals are required for narration-based matches to avoid blocking unrelated
 * videos that happen to discuss common chess vocabulary.
 */
export function findDuplicateContent(candidate: ContentSnapshot, recent: ContentSnapshot[]): string | null {
  const candidateCaption = wordSet(candidate.caption ?? "");
  const candidateNarration = wordSet(narration(candidate));
  const candidateStory = wordSet(storyText(candidate));
  const candidateMoves = moves(candidate);

  for (const prior of recent) {
    const captionScore = jaccard(candidateCaption, wordSet(prior.caption ?? ""));
    if (captionScore >= 0.82) {
      return `caption similarity ${captionScore.toFixed(2)} with "${prior.title}"`;
    }

    const priorNarration = wordSet(narration(prior));
    const narrationScore = jaccard(candidateNarration, priorNarration);
    const narrationOverlap = overlapCoefficient(candidateNarration, priorNarration);
    const storyScore = jaccard(candidateStory, wordSet(storyText(prior)));
    const priorMoves = moves(prior);
    const moveScore = jaccard(new Set(candidateMoves), new Set(priorMoves));
    const sameLine = candidateMoves.length > 0
      && candidateMoves.length === priorMoves.length
      && candidateMoves.every((move, index) => move === priorMoves[index]);

    if (sameLine && narrationOverlap >= 0.68 && candidateNarration.size >= 7) {
      return `same chess line and repeated narration (${narrationScore.toFixed(2)}) as "${prior.title}"`;
    }
    if (narrationScore >= 0.78 && (storyScore >= 0.52 || moveScore >= 0.50)) {
      return `story/narration similarity (${storyScore.toFixed(2)}/${narrationScore.toFixed(2)}) with "${prior.title}"`;
    }
    if (storyScore >= 0.76 && narrationScore >= 0.68) {
      return `overall story similarity (${storyScore.toFixed(2)}) and narration overlap with "${prior.title}"`;
    }
    if (moveScore >= 0.85 && narrationScore >= 0.70) {
      return `chess-line similarity ${moveScore.toFixed(2)} and narration similarity ${narrationScore.toFixed(2)} with "${prior.title}"`;
    }
  }
  return null;
}
