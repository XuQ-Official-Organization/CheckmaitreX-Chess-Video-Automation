import { Chess } from "chess.js";
import type { Env, NarrationSegment } from "../types";
import { validateLine } from "./validate";
import type { Angle } from "./angles";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_ATTEMPTS = 4;
const MAX_SEGMENTS = 24;
const MIN_SEGMENTS = 10;
const MIN_WORDS_PER_SECOND = 2.2;
const MAX_WORDS_PER_SECOND = 2.8;
const SIMILARITY_LIMIT = 0.6;

export interface GeneratedContent {
  title: string;
  subtitle: string;
  topicKey: string;
  startFen: string | null;
  moves: string[];
  segments: NarrationSegment[];
  contentSource: "llm" | "fallback";
  attempts: number;
}

export interface GenerateOptions {
  angle: Angle;
  seed: string;
  recentTitles: string[];
  targetSeconds: number;
}

interface RawPlan {
  title?: unknown;
  subtitle?: unknown;
  topicKey?: unknown;
  startFen?: unknown;
  moves?: unknown;
  segments?: unknown;
}

// ---------------------------------------------------------------------------
// Similarity guard
// ---------------------------------------------------------------------------

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "of", "in", "on", "to", "for", "with", "is",
  "are", "how", "why", "what", "your", "you", "it", "that", "this", "from",
  "at", "by", "as", "be", "when", "not",
]);

function tokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
  );
}

function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let hit = 0;
  for (const word of ta) if (tb.has(word)) hit += 1;
  return hit / Math.min(ta.size, tb.size);
}

function closest(title: string, recent: string[]): { title: string; score: number } {
  let best = { title: "", score: 0 };
  for (const candidate of recent) {
    const score = similarity(title, candidate);
    if (score > best.score) best = { title: candidate, score };
  }
  return best;
}

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

function buildPrompt(opts: GenerateOptions, feedback: string): string {
  const minutes = (opts.targetSeconds / 60).toFixed(1);
  const minWords = Math.floor(opts.targetSeconds * MIN_WORDS_PER_SECOND);
  const maxWords = Math.ceil(opts.targetSeconds * MAX_WORDS_PER_SECOND);
  const banned = opts.recentTitles.length
    ? opts.recentTitles.slice(0, 40).map((t) => `- ${t}`).join("\n")
    : "- (nothing published yet)";

  return [
    `You write one premium chess video, approximately ${minutes} minutes long, for a daily chess channel.`,
    "",
    "Create a complete, original, factually careful chess lesson or story with a clear educational payoff.",
    "Avoid filler, generic statements, repeated ideas, empty hype, and move-by-move narration that merely names moves.",
    "Explain WHY each important move or idea matters, what the opponent threatens, and what the viewer should learn.",
    "Use concrete chess vocabulary accurately. Never invent historical facts, player quotes, tournament details, or engine evaluations.",
    "",
    `ANGLE: ${opts.angle.label}`,
    `SHAPE: ${opts.angle.shape}`,
    `DIRECTION: ${opts.angle.direction}`,
    "",
    `NOVELTY CONSTRAINT: ${opts.seed}`,
    "Treat this as a nudge, not a cage. The only hard rule is that the result must be chess-related and legal.",
    "",
    "Do not reuse any of these already-published titles:",
    banned,
    "",
    "Return ONLY a JSON object. No prose. No markdown fence.",
    "{",
    '  "title": "max 60 chars, specific, no clickbait",',
    '  "subtitle": "max 90 chars",',
    '  "topicKey": "kebab-case-slug",',
    '  "startFen": null or a legal unfinished FEN,',
    '  "moves": ["e4", "e5", "..."],',
    '  "segments": [{"moveIndex": 0, "text": "12 to 28 words of narration"}]',
    "}",
    "",
    "Rules:",
    "- moves: 4 to 40 plies, every move legal in sequence from startFen (or the initial position when startFen is null).",
    "- moves must be SAN, not coordinate notation.",
    "- For a position study, the second FEN field (active color) must be w, so White makes the first move.",
    "- Read the FEN active-color field before choosing the first move. Then alternate White and Black after every ply.",
    "- Do not invent or estimate SAN. Every move must be legal from the exact board position after the previous move.",
    "- If validation feedback supplies a complete legal-move list, choose the corrected move from that list exactly.",
    `- segments: ${MIN_SEGMENTS} to ${MAX_SEGMENTS} items. moveIndex is the 0-based ply the narration refers to.`,
    "- Each segment should contain 12 to 28 spoken words and explain a distinct visual beat.",
    "- Structure narration as hook, context, explanation, demonstration, takeaway, and concise close.",
    "- Every sentence must add a new fact, chess idea, or useful explanation; remove filler and repetition.",
    `- Total narration must contain ${minWords} to ${maxWords} words, targeting ${opts.targetSeconds} seconds.`,
    "- Never invent a move. If you are unsure of a line, choose a shorter line you are sure about.",
    "- Keep the script engaging when spoken aloud; write natural sentences, not database labels or bullet fragments.",
    "- Do not claim a move is winning, forced, brilliant, or best unless the supplied line proves the claim.",
    feedback ? `\nYour previous attempt was rejected: ${feedback}\nFix exactly that and return the full JSON again.` : "",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// Parsing helpers
// ---------------------------------------------------------------------------

function extractJson(text: string): RawPlan | null {
  const cleaned = text.replace(/```json/gi, "```").split("```").join("\n");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as RawPlan)
      : null;
  } catch {
    return null;
  }
}

/** Workers AI JSON Mode returns a parsed object; regular text mode returns a string. */
function extractModelPlan(output: unknown): RawPlan | null {
  let value = output;
  if (value && typeof value === "object" && !Array.isArray(value) && "response" in value) {
    value = (value as { response?: unknown }).response;
  }
  if (typeof value === "string") return extractJson(value);
  if (value && typeof value === "object" && !Array.isArray(value)) return value as RawPlan;
  return null;
}

function describeResponseShape(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value !== "object") return typeof value;
  const keys = Object.keys(value as Record<string, unknown>).slice(0, 8);
  return keys.length ? "object with keys " + keys.join(", ") : "object without keys";
}
function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "chess-video";
}

function normalizeSegments(input: unknown, plyCount: number): NarrationSegment[] | null {
  if (!Array.isArray(input) || input.length < MIN_SEGMENTS || input.length > MAX_SEGMENTS) {
    return null;
  }

  const out: NarrationSegment[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") return null;
    const record = item as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    const moveIndex = Number(record.moveIndex);
    const words = text.split(/\s+/).filter(Boolean).length;
    if (words < 10 || words > 35 || !Number.isInteger(moveIndex) || moveIndex < 0 || moveIndex >= plyCount) {
      return null;
    }
    out.push({ moveIndex, text });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

export async function generateContent(env: Env, opts: GenerateOptions): Promise<GeneratedContent> {
  let feedback = "";

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (feedback) console.warn(`generate: attempt ${attempt} rejected — ${feedback}`);
    const temperature = Math.min(0.25 + attempt * 0.05, 0.5);

    let modelOutput: unknown;
    try {
      modelOutput = await env.AI.run(MODEL as never, {
        messages: [
          { role: "system", content: "Return only the requested chess-video JSON object." },
          { role: "user", content: buildPrompt(opts, feedback) },
        ],
        response_format: {
          type: "json_schema",
          json_schema: {
            type: "object",
            properties: {
              title: { type: "string", maxLength: 90 },
              subtitle: { type: "string", maxLength: 120 },
              topicKey: { type: "string" },
              startFen: { type: ["string", "null"] },
              moves: { type: "array", minItems: 4, maxItems: 40, items: { type: "string" } },
              segments: {
                type: "array",
                minItems: MIN_SEGMENTS,
                maxItems: MAX_SEGMENTS,
                items: {
                  type: "object",
                  properties: {
                    moveIndex: { type: "integer", minimum: 0 },
                    text: { type: "string", minLength: 60 },
                  },
                  required: ["moveIndex", "text"],
                  additionalProperties: false,
                },
              },
            },
            required: ["title", "subtitle", "topicKey", "startFen", "moves", "segments"],
            additionalProperties: false,
          },
        },
        temperature,
        max_tokens: 6144,
        repetition_penalty: 1.08,
        frequency_penalty: 0.15,
      } as never);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      feedback = "the model inference failed (" + message.slice(0, 500) + ")";
      // Brief backoff prevents immediate retries from amplifying transient
      // Workers AI throttling or upstream availability failures.
      if (attempt < MAX_ATTEMPTS - 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 750 * 2 ** attempt));
      }
      continue;
    }

    const raw = extractModelPlan(modelOutput);
    if (!raw) {
      feedback = "the model response was not a usable JSON object (" + describeResponseShape(modelOutput) + ")";
      continue;
    }
    const title = typeof raw.title === "string" ? raw.title.trim() : "";
    if (!title || title.length > 90) {
      feedback = "title was missing or longer than 90 characters";
      continue;
    }

    const near = closest(title, opts.recentTitles);
    if (near.score >= SIMILARITY_LIMIT) {
      feedback = `the title "${title}" is too close to the already-published "${near.title}"`;
      continue;
    }

    const startFen =
      typeof raw.startFen === "string" && raw.startFen.trim() !== "" ? raw.startFen.trim() : null;

    const moves = Array.isArray(raw.moves)
      ? raw.moves.map((m) => String(m).trim()).filter((m) => m !== "")
      : [];

    const positionStartsWithWhite = startFen !== null && startFen.trim().split(/\s+/)[1] === "w";
    const angleShapeValid = opts.angle.id === "position"
      ? startFen !== null && positionStartsWithWhite && moves.length >= 4 && moves.length <= 8
      : startFen === null && moves.length >= 8 && moves.length <= 24;
    if (!angleShapeValid) {
      feedback = opts.angle.id === "position" && startFen !== null && !positionStartsWithWhite
        ? "for a position study, the FEN active-color field must be w (White to move first)"
        : "the startFen or move count does not match the " + opts.angle.id + " angle requirements";
      continue;
    }

    const check = validateLine(startFen, moves);
    if (!check.ok) {
      feedback = check.error ?? "the move line was rejected";
      continue;
    }

    const segments = normalizeSegments(raw.segments, moves.length);
    if (!segments) {
      feedback = "segments must be " + MIN_SEGMENTS + " to " + MAX_SEGMENTS + " valid items with non-empty text and moveIndex values inside the move list";
      continue;
    }

    const narrationWords = segments.reduce(
      (total, segment) => total + segment.text.split(/\s+/).filter(Boolean).length,
      0,
    );
    const minWords = Math.floor(opts.targetSeconds * MIN_WORDS_PER_SECOND);
    const maxWords = Math.ceil(opts.targetSeconds * MAX_WORDS_PER_SECOND);
    if (narrationWords < minWords || narrationWords > maxWords) {
      feedback = "narration must contain " + minWords + "-" + maxWords + " words for the " + opts.targetSeconds + "-second target; got " + narrationWords;
      continue;
    }

    const subtitle =
      typeof raw.subtitle === "string" && raw.subtitle.trim() !== ""
        ? raw.subtitle.trim().slice(0, 120)
        : title;

    const topicKey =
      typeof raw.topicKey === "string" && raw.topicKey.trim() !== ""
        ? slugify(raw.topicKey)
        : slugify(title);

    return {
      title,
      subtitle,
      topicKey,
      startFen,
      moves,
      segments,
      contentSource: "llm",
      attempts: attempt + 1,
    };
  }

  const reason = feedback || "no valid AI response was produced";
  console.error(`generate: rejected all ${MAX_ATTEMPTS} AI attempts; refusing low-quality fallback content. Last reason: ${reason}`);
  throw new Error(`AI_CONTENT_GENERATION_FAILED after ${MAX_ATTEMPTS} attempts: ${reason}`);
}
