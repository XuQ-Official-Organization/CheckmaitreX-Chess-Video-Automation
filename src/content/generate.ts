import { Chess } from "chess.js";
import type { Env, NarrationSegment } from "../types";
import { validateLine } from "./validate";
import type { Angle } from "./angles";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_ATTEMPTS = 4;
const MAX_SEGMENTS = 28;
const MIN_SEGMENTS = 14;
const MIN_WORDS_PER_SECOND = 2.25;
const MAX_WORDS_PER_SECOND = 2.75;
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
  const minutes = Math.max(3, Math.round(opts.targetSeconds / 60));
  const minWords = Math.floor(opts.targetSeconds * MIN_WORDS_PER_SECOND);
  const maxWords = Math.ceil(opts.targetSeconds * MAX_WORDS_PER_SECOND);
  const banned = opts.recentTitles.length
    ? opts.recentTitles.slice(0, 40).map((t) => `- ${t}`).join("\n")
    : "- (nothing published yet)";

  return [
    `You write one chess video, about ${minutes} minutes long, for a daily channel.`,
    "",
    "Pick ONE chess-related subject. Any subject. There is no list to choose from and no quota to fill.",
    "Do not pick the first obvious subject that comes to mind; go one level deeper than that.",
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
    '  "segments": [{"moveIndex": 0, "text": "20 to 45 words of narration"}]',
    "}",
    "",
    "Rules:",
    "- moves: 4 to 40 plies, every move legal in sequence from startFen (or the initial position when startFen is null).",
    "- moves must be SAN, not coordinate notation.",
    `- segments: ${MIN_SEGMENTS} to ${MAX_SEGMENTS} items. moveIndex is the 0-based ply the narration refers to.`,
    "- Each segment should contain about 20 to 45 spoken words, not a short caption.",
    `- Total narration must contain ${minWords} to ${maxWords} words, targeting ${opts.targetSeconds} seconds.`,
    "- Never invent a move. If you are unsure of a line, choose a shorter line you are sure about.",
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
    if (!text || !Number.isInteger(moveIndex) || moveIndex < 0 || moveIndex >= plyCount) {
      return null;
    }
    out.push({ moveIndex, text });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Fallback: legal by construction, no engine, no container
// ---------------------------------------------------------------------------

function fallbackContent(opts: GenerateOptions): GeneratedContent {
  const chess = new Chess();
  const moves: string[] = [];
  let startFen: string | null = null;

  // Position-study fallback starts from a legal middlegame position.
  if (opts.angle.id === "position") {
    for (let i = 0; i < 8 && !chess.isGameOver(); i += 1) {
      const legal = chess.moves();
      if (legal.length === 0) break;
      chess.move(legal[Math.floor(Math.random() * legal.length)]);
    }
    startFen = chess.fen();
  }

  const target = opts.angle.id === "position"
    ? 4 + Math.floor(Math.random() * 5)
    : 10 + Math.floor(Math.random() * 15); // 10..24 plies

  for (let i = 0; i < target; i += 1) {
    if (chess.isGameOver()) break;
    const legal = chess.moves();
    if (legal.length === 0) break;
    const pick = legal[Math.floor(Math.random() * legal.length)];
    chess.move(pick);
    moves.push(pick);
  }

  const segments: NarrationSegment[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    const white = moves[i];
    const black = moves[i + 1];
    const text = black
      ? `White plays ${white}, and Black answers ${black}.`
      : `White plays ${white}.`;
    segments.push({ moveIndex: i, text });
  }

  const lineLabel = moves.slice(0, 4).join(" ");
  const title = (opts.angle.label + ": " + lineLabel).slice(0, 90);
  return {
    title,
    subtitle: "Fallback legal line: " + lineLabel,
    topicKey: slugify(opts.angle.id + "-" + lineLabel + "-" + Date.now()),
    startFen,
    moves,
    segments,
    contentSource: "fallback",
    attempts: MAX_ATTEMPTS,
  };
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

export async function generateContent(env: Env, opts: GenerateOptions): Promise<GeneratedContent> {
  let feedback = "";

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (feedback) console.warn(`generate: attempt ${attempt} rejected — ${feedback}`);
    const temperature = Math.min(0.4 + attempt * 0.15, 1.0);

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
                    text: { type: "string", minLength: 40 },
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
        max_tokens: 4096,
      } as never);
    } catch (err) {
      feedback = "the model inference failed (" + (err as Error).message + ")";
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

    const angleShapeValid = opts.angle.id === "position"
      ? startFen !== null && moves.length >= 4 && moves.length <= 8
      : startFen === null && moves.length >= 8 && moves.length <= 24;
    if (!angleShapeValid) {
      feedback = "the startFen or move count does not match the " + opts.angle.id + " angle requirements";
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

  console.warn(`generate: falling back after ${MAX_ATTEMPTS} attempts — last reason: ${feedback}`);
  return fallbackContent(opts);
}
