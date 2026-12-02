import { generateContent } from "../src/content/generate.js";
import { findDuplicateContent } from "../src/content/duplicate.js";
import { validateLine } from "../src/content/validate.js";
import { ANGLES, pickAngle } from "../src/content/angles.js";
import type { Env } from "../src/types.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const texts = [
  "The challenger entered the hall before sunrise, determined to test a quiet opening idea against the reigning champion.",
  "Across the board, the champion arranged the pieces and studied the unfamiliar opponent with unusual patience.",
  "The first moves looked ordinary, yet both players were preparing a deeper positional struggle in the center.",
  "A central pawn advanced, claiming useful space while the rival developed a knight and prepared a safe castle.",
  "The crowd noticed the tension as the queen side pieces began to coordinate around a vulnerable central square.",
  "One precise exchange changed the pawn structure and left a lasting weakness near the middle of the board.",
  "The challenger used that weakness to improve a rook, increase pressure, and restrict the champion's active pieces.",
  "After the final sequence, both players examined the position and understood why patience had decided the game.",
];

function makePlan(moves: string[]) {
  return {
    title: "The Quiet Center",
    subtitle: "A test of patience and position",
    caption: "A distinct story about patience, pressure, and a changing chess position.",
    startFen: null,
    moves,
    cast: [
      { id: "hero", color: "#f6821f", height: 1 },
      { id: "rival", color: "#4a9eda", height: 1.05 },
    ],
    segments: texts.map((text, index) => ({
      moveIndex: Math.round((index / 7) * 4),
      text,
      environment: "hall",
      camera: { shot: "medium", focus: 0.5 },
      actors: [
        { id: "hero", x: 0.3, pose: "sit", arms: "reach", motion: "still", face: "right" },
        { id: "rival", x: 0.7, pose: "sit", arms: "reach", motion: "still", face: "left" },
      ],
      props: ["table", "board"],
    })),
  };
}

async function testStructuredResponseObject() {
  let captured: Record<string, unknown> | undefined;
  const env = {
    AI: {
      run: async (_model: unknown, options: unknown) => {
        captured = options as Record<string, unknown>;
        return { response: makePlan(["e4", "e5", "Nf3", "Nc6"]) };
      },
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "test seed",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.contentSource === "llm", "content must be marked as AI generated");
  assert(result.moves.length === 4, "legal SAN moves must be retained");
  assert(result.segments[0].fen, "each scene must include a board FEN");
  assert(result.segments[7].fen !== result.segments[0].fen, "board position must progress");
  assert(Boolean(captured?.response_format), "Workers AI JSON schema mode must be requested");
  const schema = (captured?.response_format as { json_schema?: { properties?: Record<string, { type?: unknown; maxItems?: number }> } })?.json_schema;
  assert(schema?.properties?.caption?.type === "string", "the model must return a dedicated social caption");
  assert(schema?.properties?.startFen?.type === "null", "generated games must use the standard starting position");
  assert(schema?.properties?.moves?.maxItems === 24, "the generated SAN line must remain bounded");
}

async function testLongFormUsesTargetSizedNarration() {
  let prompt = "";
  const plan = makePlan(["e4", "e5", "Nf3", "Nc6"]);
  const original = plan.segments;
  plan.segments = Array.from({ length: 20 }, (_, index) => ({
    ...original[index % original.length],
    moveIndex: Math.round((index / 19) * 4),
  }));
  const env = {
    AI: {
      run: async (_model: unknown, options: unknown) => {
        const request = options as { messages: Array<{ role: string; content: string }> };
        prompt = request.messages.find((message) => message.role === "user")?.content ?? "";
        return { response: plan };
      },
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "long form test",
    recentTitles: [],
    targetSeconds: 150,
  });
  assert(result.segments.length === 20, "a 150-second story should require 20 narration segments");
  assert(prompt.includes("at least 20 narration segments"), "the prompt must request enough segments for the target duration");
}

async function testStringResponseShape() {
  const env = {
    AI: {
      run: async () => ({ response: JSON.stringify(makePlan(["e4", "e5", "Nf3", "Nc6"])) }),
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "test seed",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.segments.length === 8, "all eight narration scenes should be retained");
}

async function testOpenAIChatCompletionResponseShape() {
  const env = {
    AI: {
      run: async () => ({
        id: "test-response",
        object: "chat.completion",
        choices: [{
          index: 0,
          message: {
            role: "assistant",
            content: JSON.stringify(makePlan(["e4", "e5", "Nf3", "Nc6"])),
          },
          finish_reason: "stop",
        }],
      }),
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "test seed",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.contentSource === "llm", "OpenAI-compatible Workers AI responses must be parsed as AI content");
  assert(result.title === "The Quiet Center", "the structured title must be retained");
}

async function testRejectedResponseFeedsFeedbackIntoRetry() {
  let calls = 0;
  let retryPrompt = "";
  const env = {
    AI: {
      run: async (_model: unknown, options: unknown) => {
        calls += 1;
        const request = options as { messages: Array<{ role: string; content: string }> };
        if (calls === 3) retryPrompt = request.messages.find((message) => message.role === "user")?.content ?? "";
        if (calls === 1) return { response: makePlan(["e4", "e5", "Nf3", "Qh9"]) };
        if (calls === 2) return { response: { moves: ["e4", "e5", "Nf3", "Qh9"] } };
        return { response: makePlan(["e4", "e5", "Nf3", "Nc6"]) };
      },
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "test seed",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.attempts === 2, "the full-plan retry should repair a failed targeted repair");
  assert(calls === 3, "one targeted repair should be followed by one bounded full-plan retry");
  assert(retryPrompt.includes("chess line rejected"), "the next full-plan prompt must include validation feedback");
}

async function testShortNarrationGetsSpecificRepairInstructions() {
  let calls = 0;
  let retryPrompt = "";
  const shortPlan = makePlan(["e4", "e5", "Nf3", "Nc6"]);
  shortPlan.segments = shortPlan.segments.map((segment) => ({ ...segment, text: "A quiet move changes everything." }));
  const env = {
    AI: {
      run: async (_model: unknown, options: unknown) => {
        calls += 1;
        const request = options as { messages: Array<{ role: string; content: string }> };
        if (calls === 2) retryPrompt = request.messages.find((message) => message.role === "user")?.content ?? "";
        return { response: calls === 1 ? shortPlan : makePlan(["e4", "e5", "Nf3", "Nc6"]) };
      },
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "test seed",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.attempts === 2, "the short narration should be regenerated on retry");
  assert(retryPrompt.includes("add at least 80 words"), "retry must state the exact narration deficit");
  assert(retryPrompt.includes("do not add filler"), "retry must require meaningful expansion");
}

async function testInvalidAiOutputUsesValidatedCuratedFallback() {
  let calls = 0;
  const env = { AI: { run: async () => { calls += 1; return { response: makePlan(Array.from({ length: 25 }, () => "e4")) }; } } } as unknown as Env;
  const result = await generateContent(env, { angle: ANGLES[0], seed: "invalid line edition 2026-12-02-2", recentTitles: [], recentContent: [], targetSeconds: 60 });
  assert(calls === 4, "AI attempts must remain bounded before fallback");
  assert(result.contentSource === "curated", "invalid AI output must fall back to curated original content");
  assert(validateLine(null, result.moves).ok, "curated fallback chess moves must all be legal");
  assert(result.segments.length >= 8, "curated fallback must include enough scenes for video rendering");
}
async function testModelOutageUsesUniqueValidatedFallback() {
  let calls = 0;
  const env = { AI: { run: async () => { calls += 1; throw new Error("3046: Request timeout"); } } } as unknown as Env;
  const result = await generateContent(env, { angle: ANGLES[0], seed: "timeout recovery edition 2026-12-02-2", recentTitles: [], recentContent: [], targetSeconds: 150 });
  assert(calls === 4, "AI retries must remain bounded before fallback");
  assert(result.contentSource === "curated", "model outage must still produce a validated video payload");
  assert(validateLine(null, result.moves).ok, "fallback SAN must pass chess.js replay");
  assert(result.moves.length >= 20, "fallback must contain a complete playable training line");
  assert(result.segments.length === 20, "150-second fallback must contain 20 narration scenes");
  const words = result.segments.reduce((total, segment) => total + segment.text.split(/\\s+/).filter(Boolean).length, 0);
  assert(words >= 300 && words <= 405, "fallback narration must fit the configured 150-second target");
  assert(result.segments.every((segment) => Boolean(segment.fen)), "every fallback scene must carry a validated board position");
}
async function testDuplicateNarrationAndMovesAreRejected() {
  const plan = makePlan(["e4", "e5", "Nf3", "Nc6"]);
  plan.title = "A completely different headline";
  plan.subtitle = "A newly worded subtitle";
  plan.caption = "A fresh sounding caption that still describes the same repeated story.";
  const recent = [{ title: "Earlier story", subtitle: "Earlier subtitle", caption: "An older caption",
    moves: ["e4", "e5", "Nf3", "Nc6"], segments: plan.segments.map((segment) => ({ text: segment.text })) }];
  let calls = 0;
  const env = { AI: { run: async () => { calls += 1; return { response: plan }; } } } as unknown as Env;
  const result = await generateContent(env, { angle: ANGLES[0], seed: "duplicate test edition 2026-12-02-2", recentTitles: [], recentContent: recent, targetSeconds: 60 });
  assert(result.contentSource === "curated", "a repeated AI story must be replaced by a different curated study");
  assert(Boolean(findDuplicateContent({ title: result.title, subtitle: result.subtitle, caption: result.caption, moves: result.moves, segments: result.segments }, recent)) === false, "curated fallback must pass the cross-run duplicate guard");
  assert(calls === 4, "duplicate AI content must be retried only within the configured bound");
}

function testValidationFeedbackIncludesEveryLegalMove() {
  const result = validateLine(null, ["Qh9", "e5", "Nf3", "Nc6"]);
  assert(!result.ok && Boolean(result.error), "an invalid SAN move must be rejected");
  assert(result.error?.includes("All legal moves here (20):"), "validation must disclose the complete legal move count");
  assert(result.error?.includes("h4") && result.error.includes("Na3"), "validation must include legal moves beyond the former 14-move truncation");
  assert(result.invalidPly === 0, "validation must expose the exact zero-based illegal ply");
  assert(result.positionFen, "validation must expose the exact position before the illegal move");
  assert(result.legalMoves?.includes("e4"), "validation must expose structured legal SAN moves");
  assert(Array.isArray(result.validPrefix) && result.validPrefix.length === 0, "validation must expose the preserved legal prefix");
}

async function testTargetedChessRepairUsesLegalMovesAndPreservesPrefix() {
  const prompts: string[] = [];
  const invalidPlan = makePlan(["e4", "e5", "Nf3", "Qh9"]);
  const repairedMoves = ["e4", "e5", "Nf3", "Nc6"];
  const env = {
    AI: {
      run: async (_model: unknown, options: unknown) => {
        const request = options as { messages: Array<{ role: string; content: string }> };
        prompts.push(request.messages.find((message) => message.role === "user")?.content ?? "");
        if (prompts.length === 1) return { response: invalidPlan };
        return { response: { moves: repairedMoves } };
      },
    },
  } as unknown as Env;
  const result = await generateContent(env, {
    angle: ANGLES[0],
    seed: "targeted repair test",
    recentTitles: [],
    targetSeconds: 60,
  });
  assert(result.attempts === 1, "a valid targeted repair should avoid regenerating the whole story");
  assert(result.moves.join(" ") === repairedMoves.join(" "), "the repaired legal SAN line must be used");
  assert(prompts.length === 2, "an illegal line should trigger one targeted repair request");
  assert(prompts[1].includes("zero-based ply 3"), "repair prompt must identify the first illegal ply");
  assert(prompts[1].includes("Nc6") && prompts[1].includes('"e4","e5","Nf3"'), "repair prompt must include legal choices and immutable prefix");
}


function testParaphrasedStoryIsRejected() {
  const candidate = {
    title: "A champion learns patience",
    subtitle: "The turning point in a quiet game",
    caption: "A champion discovers patience when a quiet positional choice changes the entire contest.",
    moves: ["d4", "d5", "c4", "e6"],
    segments: [{ text: "The champion waits for the right moment. A small positional weakness becomes the key to the game." }],
  };
  const recent = [{
    title: "Patience decides the match",
    subtitle: "One weakness changes everything",
    caption: "Patience changes the contest when a positional weakness becomes the turning point.",
    moves: ["d4", "d5", "c4", "e6"],
    segments: [{ text: "The champion waits for the correct moment. A small weakness in the position decides the game." }],
  }];
  assert(Boolean(findDuplicateContent(candidate, recent)), "paraphrased story content must be blocked");
}

function testFixedWeeklyEditorialProgramme() {
  const expected = [["2026-11-30","chess-chronicles"],["2026-12-01","chess-psychology"],["2026-12-02","chess-legends"],["2026-12-03","chess-mysteries"],["2026-12-04","chess-universe"],["2026-12-05","chronicles-special"],["2026-12-06","chess-spotlight"]] as const;
  for (const [day, id] of expected) {
    assert(pickAngle(day).id === id, "incorrect editorial theme for " + day);
  }
  assert(ANGLES.length === 7, "exactly seven editorial themes are required");
  const expectedSlots = ["Opening Feature", "Human Decision", "Board Turning Point", "Midnight Feature"];
  const slotAngles = expectedSlots.map((_label, slot) => pickAngle("2026-12-01", slot));
  assert(slotAngles.every((angle) => angle.id === "chess-psychology"), "all four slots must share the daily editorial theme");
  assert(slotAngles.every((angle, slot) => angle.label.includes(expectedSlots[slot])), "each slot must use its distinct assignment");
  assert(new Set(slotAngles.map((angle) => angle.label)).size === 4, "four slot assignments must be distinct");
  let rejectedFifthSlot = false;
  try { pickAngle("2026-12-01", 4); } catch { rejectedFifthSlot = true; }
  assert(rejectedFifthSlot, "a fifth daily slot must be rejected");
}
async function main() {
  testFixedWeeklyEditorialProgramme();
  testParaphrasedStoryIsRejected();
  testValidationFeedbackIncludesEveryLegalMove();
  await testTargetedChessRepairUsesLegalMovesAndPreservesPrefix();
  await testStructuredResponseObject();
  await testLongFormUsesTargetSizedNarration();
  await testStringResponseShape();
  await testOpenAIChatCompletionResponseShape();
  await testRejectedResponseFeedsFeedbackIntoRetry();
  await testInvalidAiOutputUsesValidatedCuratedFallback();
  await testModelOutageUsesUniqueValidatedFallback();
  await testDuplicateNarrationAndMovesAreRejected();
  console.log("Video content tests passed.");
}

void main().catch((error) => {
  console.error(error);
  throw error;
});
