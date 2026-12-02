import type { Env, NarrationSegment, StageActor, StoryCharacter } from "../types";
import { Chess } from "chess.js";
import type { Angle } from "./angles";
import { validateLine } from "./validate";
import { findDuplicateContent, type ContentSnapshot } from "./duplicate";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_ATTEMPTS = 4;
const MAX_MOVES = 24;
const MAX_SEGMENTS = 40;
const MIN_SEGMENTS = 8;
const MAX_ACTORS = 3;
const MAX_PROPS = 3;
const SIMILARITY_LIMIT = 0.6;

const POSES = ["stand", "sit", "lean", "slump", "cheer"] as const;
const ARMS = ["down", "reach", "up", "crossed", "chin", "point"] as const;
const MOTIONS = ["still", "bob", "sway", "walk", "hop", "tremble"] as const;
const FACES = ["left", "right"] as const;
const PROPS = ["table", "board", "clock", "crowd", "bubble"] as const;
const ENVIRONMENTS = ["hall", "castle", "street", "room", "arena", "outdoor", "void"] as const;
const SHOTS = ["wide", "two", "medium", "group", "close"] as const;

export interface GeneratedContent {
  title: string;
  subtitle: string;
  caption: string;
  topicKey: string;
  cast: StoryCharacter[];
  segments: NarrationSegment[];
  startFen: string | null;
  moves: string[];
  contentSource: "llm" | "curated";
  attempts: number;
}
export interface GenerateOptions {
  angle: Angle;
  seed: string;
  recentTitles: string[];
  recentContent?: ContentSnapshot[];
  targetSeconds: number;
}
interface RawPlan { title?: unknown; subtitle?: unknown; caption?: unknown; cast?: unknown; startFen?: unknown; moves?: unknown; segments?: unknown; }

const STOPWORDS = new Set([
  "the","a","an","and","or","of","in","on","to","for","with","is","are","how",
  "why","what","your","you","it","that","this","from","at","by","as","be",
  "when","not","his","her","their","was","were",
]);

function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().replace(/[^a-z0-9\s]/g," ").split(/\s+/)
    .filter((w)=>w.length>2&&!STOPWORDS.has(w)));
}
function similarity(a:string,b:string):number {
  const ta=tokens(a),tb=tokens(b);
  if(!ta.size||!tb.size)return 0;
  let hit=0; for(const word of ta)if(tb.has(word))hit+=1;
  return hit/Math.min(ta.size,tb.size);
}
function closest(title:string,recent:string[]):{title:string;score:number} {
  let best={title:"",score:0};
  for(const candidate of recent){const score=similarity(title,candidate);if(score>best.score)best={title:candidate,score};}
  return best;
}
function extractJson(text:string):RawPlan|null {
  const cleaned=text.replace(/```json/gi,"```").split("```").join("\n");
  const start=cleaned.indexOf("{"),end=cleaned.lastIndexOf("}");
  if(start===-1||end<=start)return null;
  try{return JSON.parse(cleaned.slice(start,end+1)) as RawPlan;}catch{return null;}
}
function slugify(value:string):string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,60);
}

function pick<T extends readonly string[]>(allowed:T,value:unknown,fallback:T[number]):T[number] {
  const text=typeof value==="string"?value.trim().toLowerCase():"";
  return (allowed as readonly string[]).includes(text)?text as T[number]:fallback;
}
function normalizeCast(raw:unknown):StoryCharacter[] {
  const source=Array.isArray(raw)?raw:[];
  const out:StoryCharacter[]=[];
  for(const item of source.slice(0,6)){
    if(!item||typeof item!=="object")continue;
    const rec=item as Record<string,unknown>;
    const id=typeof rec.id==="string"?rec.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g,"").slice(0,24):"";
    if(!id||out.some((x)=>x.id===id))continue;
    const height=Number(rec.height);
    out.push({id,color:typeof rec.color==="string"&&/^#[0-9a-fA-F]{6}$/.test(rec.color)?rec.color:"#e6e8eb",
      height:Number.isFinite(height)?Math.min(1.5,Math.max(.65,height)):1});
  }
  return out.length?out:[{id:"hero",color:"#f6821f",height:1},{id:"rival",color:"#4a9eda",height:1.05}];
}
function normalizeActor(raw:unknown,index:number,cast:StoryCharacter[]):StageActor {
  const rec=raw&&typeof raw==="object"?(raw as Record<string,unknown>):{};
  const ids=cast.map((x)=>x.id);
  const id=typeof rec.id==="string"&&ids.includes(rec.id)?rec.id:ids[Math.min(index,ids.length-1)];
  const x=Number(rec.x);
  return {id,x:Number.isFinite(x)?Math.min(.9,Math.max(.1,x)):.3+index*.2,
    pose:pick(POSES,rec.pose,"stand"),arms:pick(ARMS,rec.arms,"down"),
    motion:pick(MOTIONS,rec.motion,"still"),face:pick(FACES,rec.face,"right")};
}
function normalizeStage(raw:unknown,cast:StoryCharacter[]):{actors:StageActor[];props:string[];environment:typeof ENVIRONMENTS[number];camera:{shot:typeof SHOTS[number];focus:number}} {
  const rec=raw&&typeof raw==="object"?(raw as Record<string,unknown>):{};
  const actors=Array.isArray(rec.actors)?rec.actors.slice(0,MAX_ACTORS).map((a,i)=>normalizeActor(a,i,cast)):[];
  const props=Array.isArray(rec.props)?rec.props.map((p)=>typeof p==="string"?p.trim().toLowerCase():"")
    .filter((p)=>(PROPS as readonly string[]).includes(p)).slice(0,MAX_PROPS):[];
  const camera=rec.camera&&typeof rec.camera==="object"?(rec.camera as Record<string,unknown>):{};
  const focus=Number(camera.focus);
  return {actors:actors.length?actors:[normalizeActor({id:cast[0].id},0,cast)],props,
    environment:pick(ENVIRONMENTS,rec.environment,"void"),
    camera:{shot:pick(SHOTS,camera.shot,"wide"),focus:Number.isFinite(focus)?Math.min(.85,Math.max(.15,focus)):.5}};
}
function normalizeSegments(input:unknown,cast:StoryCharacter[],positions:string[],minSegments:number):NarrationSegment[]|null {
  if(!Array.isArray(input)||input.length<minSegments||input.length>MAX_SEGMENTS)return null;
  const out:NarrationSegment[]=[];
  for(const item of input.slice(0,MAX_SEGMENTS)){
    if(!item||typeof item!=="object")continue;
    const rec=item as Record<string,unknown>; const text=typeof rec.text==="string"?rec.text.trim():"";
    if(!text)continue;
    const stage=normalizeStage(rec,cast);
    const requestedIndex=Number(rec.moveIndex);
    const defaultIndex=Math.round((out.length/Math.max(1,input.length-1))*Math.max(0,positions.length-1));
    const moveIndex=Number.isInteger(requestedIndex)?Math.min(positions.length-1,Math.max(0,requestedIndex)):defaultIndex;
    out.push({moveIndex,text,fen:positions[moveIndex]??positions[0],actors:stage.actors,props:stage.props,environment:stage.environment,camera:stage.camera});
  }
  return out.length<minSegments?null:out;
}

function buildPrompt(opts:GenerateOptions,feedback=""):string {
  const minWords=Math.round(opts.targetSeconds*2.0),maxWords=Math.round(opts.targetSeconds*2.7);
  const targetWords=Math.round(opts.targetSeconds*2.35);
  const minSegments=Math.min(MAX_SEGMENTS,Math.max(MIN_SEGMENTS,Math.ceil(opts.targetSeconds/7.5)));
  const targetWordsPerSegment=Math.round(targetWords/minSegments);
  return `You are the writer, storyboard artist and animation director for CHECKMAÎTRÉX MEDIA. Brand identity: Chess Stories. Human Minds. Extraordinary Games.
STORY TYPE: ${opts.angle.label}
${opts.angle.direction}
NOVELTY NUDGE: ${opts.seed}
PREVIOUS VALIDATION FEEDBACK: ${feedback || "(none)"}
Treat validation feedback as a required correction, not a suggestion. Preserve already-valid work where possible and correct the specific failure before returning the next plan.
Do not reuse these published titles or story concepts:
${(opts.recentContent ?? []).slice(0,40).map((item)=>`- ${item.title} — ${item.subtitle}; caption: ${item.caption ?? "(legacy)"}; moves: ${(item.moves ?? []).join(" ")}; narration: ${(item.segments ?? []).slice(0,4).map((segment)=>segment.text ?? "").join(" ")}`).join("\n") || opts.recentTitles.slice(0,40).map((t)=>`- ${t}`).join("\n") || "- (none yet)"}
Do not repeat their chess move sequences, narration, story structure, or captions.

Create one coherent chess story and direct its animated stickman scenes. The story controls the animation.
First define a CAST of 1-6 reusable characters. Each character has a unique stable id, a hex color, and a relative height. Reuse those ids in every segment; never change identity colors/heights mid-story.
For every segment choose a story-specific environment and camera shot. Environments: hall, castle, street, room, arena, outdoor, void.
Camera shots: wide, two, medium, group, close. focus is a horizontal value from 0.15 to 0.85.
Allowed poses: stand, sit, lean, slump, cheer. arms: down, reach, up, crossed, chin, point.
motions: still, bob, sway, walk, hop, tremble. face: left, right.
props: table, board, clock, crowd, bubble.
Return ONLY JSON:
{
 "title":"specific title, max 60 chars",
 "subtitle":"max 90 chars",
 "caption":"a distinct 1-2 sentence social caption, max 240 chars",
 "startFen":null,
 "moves":["e4","e5","Nf3","Nc6"],
 "cast":[{"id":"hero","color":"#f6821f","height":1.0},{"id":"rival","color":"#4a9eda","height":1.05}],
 "segments":[{"moveIndex":0,"text":"spoken narration","environment":"hall",
 "camera":{"shot":"medium","focus":0.4},
 "actors":[{"id":"hero","x":0.3,"pose":"sit","arms":"reach","motion":"still","face":"right"}],
 "props":["table","board"]}]
}
Rules:
- Return at least ${minSegments} narration segments and no more than ${MAX_SEGMENTS}; aim for ${minSegments} segments with about ${targetWordsPerSegment} words each. Every segment has 1-2 spoken sentences. Do not return only the short JSON example above.
- Return a legal chess game as 4-${MAX_MOVES} SAN moves from the standard starting position. Always set startFen to null. Never invent or return a FEN string.
- Every segment must have moveIndex from 0 to the number of moves; distribute indices through the game so the board position visibly progresses.
- The SAN line must be legal, coherent, and replayable. Build it one ply at a time from the current board position; verify each move before continuing. Do not invent illegal moves or guess SAN notation. Prefer a shorter, fully legal line over a longer speculative line.
- Total narration: ${minWords} to ${maxWords} words. Aim close to ${targetWords} words (about 2.35 words/second) for approximately ${opts.targetSeconds} seconds. Do not aim for the minimum.
- Distribute narration evenly across segments. Each segment should contain two complete, natural spoken sentences with enough detail to explain the story and chess idea; do not use short filler sentences.
- First segment hooks immediately. No welcome or video introduction.
- Write a specific, truthful social caption that summarizes this story and is distinct from previous captions. Do not use generic filler.
- 1-3 actors and 0-3 props per segment. Actor ids must exist in cast.
- Vary scenes, environments, camera shots, actions and staging according to the story.
- Match visible actions to narration; no unrelated props or arbitrary scene changes.
- Do not invent historical facts. Label legends as legends; fiction must not be presented as fact.
- No stage directions inside narration text. Output valid JSON only.`;
}

const RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    title: { type: "string", minLength: 8, maxLength: 60 },
    subtitle: { type: "string", maxLength: 90 },
    caption: { type: "string", minLength: 30, maxLength: 240 },
    startFen: { type: "null" },
    moves: { type: "array", minItems: 4, maxItems: MAX_MOVES, items: { type: "string" } },
    cast: {
      type: "array", minItems: 1, maxItems: 6,
      items: {
        type: "object", additionalProperties: false,
        properties: {
          id: { type: "string" }, color: { type: "string" }, height: { type: "number" }
        },
        required: ["id", "color", "height"]
      }
    },
    segments: {
      type: "array", minItems: 8, maxItems: 40,
      items: {
        type: "object", additionalProperties: false,
        properties: {
          moveIndex: { type: "integer", minimum: 0, maximum: MAX_MOVES },
          text: { type: "string", minLength: 12, maxLength: 500 },
          environment: { type: "string", enum: ["hall", "castle", "street", "room", "arena", "outdoor", "void"] },
          camera: {
            type: "object", additionalProperties: false,
            properties: {
              shot: { type: "string", enum: ["wide", "two", "medium", "group", "close"] },
              focus: { type: "number" }
            },
            required: ["shot", "focus"]
          },
          actors: { type: "array", maxItems: 3, items: { type: "object" } },
          props: { type: "array", maxItems: 3, items: { type: "string" } }
        },
        required: ["moveIndex", "text", "environment", "camera", "actors", "props"]
      }
    }
  },
  required: ["title", "subtitle", "caption", "startFen", "moves", "cast", "segments"]
};

function parseStructuredValue(value: unknown): RawPlan | null {
  if (typeof value === "string") return extractJson(value);
  if (value && typeof value === "object" && !Array.isArray(value)) return value as RawPlan;
  if (Array.isArray(value)) {
    const text = value
      .filter((part): part is Record<string, unknown> =>
        Boolean(part) && typeof part === "object" && !Array.isArray(part))
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => String(part.text))
      .join("\n");
    return text ? extractJson(text) : null;
  }
  return null;
}

function parseModelResponse(value: unknown): RawPlan | null {
  if (typeof value === "string") return extractJson(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;

  const result = value as Record<string, unknown>;
  const response = parseStructuredValue(result.response);
  if (response) return response;

  // Workers AI has returned both its native { response } shape and an
  // OpenAI-compatible { choices: [{ message: { content } }] } shape.
  // Accept both so a valid model response is not discarded and retried.
  if (Array.isArray(result.choices)) {
    for (const choice of result.choices) {
      if (!choice || typeof choice !== "object" || Array.isArray(choice)) continue;
      const message = (choice as Record<string, unknown>).message;
      if (!message || typeof message !== "object" || Array.isArray(message)) continue;
      const record = message as Record<string, unknown>;
      const parsed = parseStructuredValue(record.parsed);
      if (parsed) return parsed;
      const content = parseStructuredValue(record.content);
      if (content) return content;
    }
  }
  return null;
}

interface ChessRepairResult {
  moves: string[];
  validation: ReturnType<typeof validateLine>;
}

/**
 * Ask the model to repair only the first illegal SAN ply. The already-valid
 * prefix is immutable, and the complete returned line is replayed locally.
 * A repair response is never trusted until chess.js validates every ply.
 */
async function repairIllegalChessLine(
  env: Env,
  originalMoves: string[],
  validation: ReturnType<typeof validateLine>,
): Promise<ChessRepairResult | null> {
  const invalidPly = validation.invalidPly;
  const legalMoves = validation.legalMoves;
  if (invalidPly === undefined || !validation.positionFen || !legalMoves?.length) return null;

  const repairSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      moves: { type: "array", minItems: 4, maxItems: MAX_MOVES, items: { type: "string" } },
    },
    required: ["moves"],
  };

  try {
    const response = await env.AI.run(MODEL as never, {
      messages: [
        {
          role: "system",
          content: "You are a precise chess SAN repair engine. Return only JSON matching the schema. Never guess a move.",
        },
        {
          role: "user",
          content: [
            "Repair this chess move list. The first illegal move is at zero-based ply " + invalidPly + ".",
            "Current position FEN: " + validation.positionFen,
            "The legal SAN moves at this exact position are: " + legalMoves.join(", "),
            "The valid prefix is immutable and must be copied exactly: " + JSON.stringify(validation.validPrefix ?? []),
            "Original full move list: " + JSON.stringify(originalMoves),
            "Replace the illegal move with exactly one move from the legal list, then replay and repair the remaining suffix so every later move is legal.",
            "Return a JSON object containing only the complete moves array. Keep at least four plies and no more than " + MAX_MOVES + ".",
          ].join("\n"),
        },
      ],
      response_format: { type: "json_schema", json_schema: repairSchema },
      temperature: 0,
      max_tokens: 2048,
    } as never) as unknown;
    const parsed = parseModelResponse(response);
    const candidate = Array.isArray(parsed?.moves)
      ? parsed.moves.filter((move): move is string => typeof move === "string").map((move) => move.trim())
      : [];
    const prefix = validation.validPrefix ?? [];
    if (
      candidate.length < 4
      || candidate.length > MAX_MOVES
      || candidate.length <= invalidPly
      || prefix.some((move, index) => candidate[index] !== move)
      || !legalMoves.includes(candidate[invalidPly])
    ) return null;

    const repairedValidation = validateLine(null, candidate);
    if (!repairedValidation.ok) return null;
    return { moves: candidate, validation: repairedValidation };
  } catch (error) {
    console.warn("generate: targeted chess-line repair failed", error instanceof Error ? error.message : String(error));
    return null;
  }
}

const FALLBACK_THEMES = ["central control", "king safety", "piece coordination", "pawn structure", "tempo", "space and development", "defensive patience", "active piece play", "endgame planning", "calculated risk", "initiative", "positional balance"] as const;
const FALLBACK_ADJECTIVES = ["Quiet", "Measured", "Patient", "Dynamic", "Careful", "Decisive", "Resilient", "Balanced", "Tactical", "Strategic", "Resourceful", "Focused"] as const;
const FALLBACK_OPENERS = [
"A strong opening creates options rather than forcing an immediate result.",
"Good development gives each piece a useful role in the position.",
"Central space matters because it influences routes for several pieces.",
"A flexible plan keeps alternatives available when the position changes.",
"King safety and piece activity must be considered together.",
"A pawn move can create space, but it can also leave weaknesses.",
"The best choice depends on the position, not on a fixed rule.",
"Coordination matters when several pieces must support the same idea.",
"A threat is useful only when the position can support it.",
"A patient move can improve a piece without creating a weakness.",
"The board rewards accurate calculation more than confident guessing.",
"An exchange changes the position and the tasks facing both sides.",
"A defended square can become important when the pawn structure shifts.",
"A useful plan connects the pieces instead of moving them separately.",
"The initiative belongs to the side that asks difficult questions.",
"A safe king gives the other pieces more freedom to operate.",
"Every move should be judged by the position it leaves behind.",
"A practical decision balances immediate threats with long-term needs.",
"The final phase rewards activity, accuracy, and a clear plan.",
"This study ends with a position that can be reviewed move by move.",
] as const;
const FALLBACK_FOLLOWUPS = ["The next decision must respect the new position.", "Both sides still have choices, so the plan remains flexible.", "No single principle replaces careful calculation.", "The position should be checked again after every exchange.", "A legal move is only the beginning of a good decision.", "The lesson is to compare plans before committing.", "Small improvements can matter more than immediate activity.", "The board gives evidence; the player must interpret it."] as const;

function stableHash(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}

function buildCuratedChessLine(seed: string, variant: number): { moves: string[]; positions: string[] } {
  const chess = new Chess();
  const moves: string[] = [];
  for (let ply = 0; ply < MAX_MOVES; ply += 1) {
    const ranked = chess.moves().map((move) => ({ move, rank: stableHash(seed + "|" + variant + "|" + ply + "|" + move) })).sort((a, b) => a.rank - b.rank);
    if (!ranked.length) break;
    let selected = ranked.find(({ move }) => { const trial = new Chess(chess.fen()); trial.move(move); return !trial.isGameOver(); })?.move;
    if (!selected) selected = ranked[0].move;
    chess.move(selected); moves.push(selected);
    if (chess.isGameOver()) break;
  }
  const validation = validateLine(null, moves);
  if (!validation.ok || !validation.positions || moves.length < 20) throw new Error("Curated chess fallback could not produce a complete legal training line.");
  return { moves, positions: validation.positions };
}

function buildCuratedFallback(opts: GenerateOptions, variant: number): GeneratedContent {
  const variantSeed = opts.seed + "|" + opts.angle.id + "|" + opts.angle.label + "|" + variant;
  const hash = stableHash(variantSeed);
  const theme = FALLBACK_THEMES[hash % FALLBACK_THEMES.length];
  const adjective = FALLBACK_ADJECTIVES[(hash >>> 4) % FALLBACK_ADJECTIVES.length];
  const edition = (hash >>> 8) % 997;
  const title = "The " + adjective + " Study of " + theme.replace(/\b\w/g, (letter) => letter.toUpperCase()) + " " + edition;
  const subtitle = "An original, legality-checked chess training game";
  const caption = title + ": an original " + opts.angle.label.toLowerCase() + " study. Follow a fully replayed legal game and examine " + theme + " through practical decisions.";
  const line = buildCuratedChessLine(variantSeed, variant);
  const cast: StoryCharacter[] = [{ id: "hero", color: "#f6821f", height: 1 }, { id: "rival", color: "#4a9eda", height: 1.05 }];
  const minSegments = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.ceil(opts.targetSeconds / 7.5)));
  const segments: NarrationSegment[] = [];
  for (let index = 0; index < minSegments; index += 1) {
    const openerIndex = (index + (hash % FALLBACK_OPENERS.length)) % FALLBACK_OPENERS.length;
    const followIndex = (index * 3 + (hash >>> 12)) % FALLBACK_FOLLOWUPS.length;
    const text = FALLBACK_OPENERS[openerIndex] + " " + FALLBACK_FOLLOWUPS[followIndex];
    const moveIndex = Math.round((index / Math.max(1, minSegments - 1)) * line.moves.length);
    const stage = normalizeStage({
      actors: [{ id: "hero", x: 0.32, pose: index % 4 === 0 ? "lean" : "stand", arms: index % 3 === 0 ? "point" : "down", motion: "still", face: "right" }, { id: "rival", x: 0.68, pose: index % 5 === 0 ? "sit" : "stand", arms: "chin", motion: "still", face: "left" }],
      props: ["table", "board"], environment: ["hall", "room", "arena", "castle"][index % 4],
      camera: { shot: ["wide", "two", "medium", "close"][index % 4], focus: 0.35 + (index % 5) * 0.075 },
    }, cast);
    segments.push({ moveIndex, text, fen: line.positions[moveIndex] ?? line.positions[line.positions.length - 1], actors: stage.actors, props: stage.props, environment: stage.environment, camera: stage.camera });
  }
  const duplicate = findDuplicateContent({ title, subtitle, caption, moves: line.moves, segments }, opts.recentContent ?? []);
  if (duplicate) throw new Error("Curated fallback variant " + variant + " was too similar to recent content: " + duplicate);
  const near = closest(title, opts.recentTitles);
  if (near.score >= SIMILARITY_LIMIT) throw new Error("Curated fallback title is too close to " + near.title + ".");
  return { title, subtitle, caption, topicKey: slugify(title), cast, segments, startFen: null, moves: line.moves, contentSource: "curated", attempts: MAX_ATTEMPTS };
}

export async function generateContent(env:Env,opts:GenerateOptions):Promise<GeneratedContent> {
  const targetSeconds=Math.round(opts.targetSeconds);
  if(!Number.isFinite(targetSeconds)||targetSeconds<60||targetSeconds>300){
    throw new Error("targetSeconds must be between 60 and 300 seconds");
  }
  const safeOpts={...opts,targetSeconds};
  let feedback="";
  for(let attempt=0;attempt<MAX_ATTEMPTS;attempt+=1){
    if(feedback)console.warn(`generate: attempt ${attempt} rejected — ${feedback}`);
    // Lower temperature keeps chess notation and structured narration more consistent across retries.
    const temperature=Math.min(0.35+attempt*0.1,0.65);
    let raw:RawPlan|null=null;
    try{
      const res=(await env.AI.run(MODEL as never,{
        messages:[
          {role:"system",content:"You are a chess story writer and legal chess-game composer. Return only the required structured JSON. Never invent historical facts."},
          {role:"user",content:buildPrompt(safeOpts,feedback)},
        ],
        response_format:{type:"json_schema",json_schema:RESPONSE_SCHEMA},
        temperature,max_tokens:8192,
      } as never)) as unknown as {response?:string};
      raw=parseModelResponse(res);
    }catch(err){feedback=`the model call failed (${err instanceof Error ? err.message : String(err)})`;continue;}
    if(!raw){feedback="your reply was not parseable JSON";continue;}
    const title=typeof raw.title==="string"?raw.title.trim():"";
    if(!title||title.length>60){feedback="title missing or longer than 60 characters";continue;}
    const near=closest(title,opts.recentTitles);
    if(near.score>=SIMILARITY_LIMIT){
      feedback=`title "${title}" is too close to the already-published "${near.title}"`;continue;
    }
    if(raw.startFen!==null){feedback="startFen must be null; use the standard starting position and do not return a FEN string";continue;}
    const startFen=null;
    let moves=Array.isArray(raw.moves)?raw.moves.filter((move):move is string=>typeof move==="string").map(move=>move.trim()):[];
    if(moves.length>MAX_MOVES){feedback=`chess line must contain no more than ${MAX_MOVES} plies; shorten it while keeping the line legal`;continue;}
    let chessValidation=validateLine(startFen,moves);
    if(!chessValidation.ok && chessValidation.invalidPly !== undefined){
      const repaired=await repairIllegalChessLine(env,moves,chessValidation);
      if(repaired){
        moves=repaired.moves;
        chessValidation=repaired.validation;
      }
    }
    if(!chessValidation.ok){feedback=`chess line rejected: ${chessValidation.error??"invalid SAN line"}. The next attempt must rebuild a legal line from the standard starting position, preserve the valid prefix, and verify every ply with chess.js.`;continue;}
    const cast=normalizeCast(raw.cast);
    const minSegments=Math.min(MAX_SEGMENTS,Math.max(MIN_SEGMENTS,Math.ceil(targetSeconds/7.5)));
    const segments=normalizeSegments(raw.segments,cast,chessValidation.positions??[],minSegments);
    if(!segments){feedback="segments must contain at least "+minSegments+" and no more than "+MAX_SEGMENTS+" objects with non-empty text";continue;}
    const wordCount=segments.reduce((total,segment)=>total+segment.text.split(/\s+/).filter(Boolean).length,0);
    // Keep runtime validation aligned with the narration rate requested in the prompt (2.0–2.7 words/sec).
    const minWords=Math.round(targetSeconds*2.0),maxWords=Math.round(targetSeconds*2.7);
    const targetWords=Math.round(targetSeconds*2.35);
    if(wordCount<minWords||wordCount>maxWords){
      const correction=wordCount<minWords
        ? `add at least ${minWords-wordCount} words (preferably ${Math.max(0,targetWords-wordCount)} words) across the existing scenes; expand the explanation and story, do not add filler`
        : `remove at least ${wordCount-maxWords} words while preserving the key chess explanation and story`;
      feedback=`narration word count ${wordCount} is outside the ${minWords}-${maxWords} range; ${correction}`;continue;
    }
    const invalidSentenceCount=segments.findIndex(segment=>{
      const count=(segment.text.match(/[.!?](?:["')\]]?)(?:\s|$)/g)??[]).length;
      return count<1||count>2;
    });
    if(invalidSentenceCount>=0){feedback=`segment ${invalidSentenceCount+1} must contain 1-2 complete spoken sentences`;continue;}
    const subtitle=typeof raw.subtitle==="string"?raw.subtitle.trim().slice(0,90):"";
    const caption=typeof raw.caption==="string"?raw.caption.trim().replace(/\s+/g," ").slice(0,240):"";
    if(caption.length<30){feedback="caption missing or too short; write a specific social caption";continue;}
    const duplicate=findDuplicateContent({title,subtitle,caption,moves,segments},opts.recentContent??[]);
    if(duplicate){feedback=`duplicate content rejected: ${duplicate}`;continue;}
    return {title,subtitle,caption,topicKey:slugify(title),cast,segments,startFen,moves,
      contentSource:"llm",attempts:attempt+1};
  }
  const reason=feedback || "unknown generation failure";
  console.error(`generate: AI generation exhausted ${MAX_ATTEMPTS} attempts; switching to a validated curated chess study: ${reason}`);
  let lastFallbackError = "";
  for (let variant = 0; variant < 32; variant += 1) {
    try { return buildCuratedFallback(safeOpts, variant); }
    catch (error) { lastFallbackError = error instanceof Error ? error.message : String(error); }
  }
  throw new Error(`AI generation failed and all validated fallback variants were rejected. Last AI reason: ${reason}. Last fallback reason: ${lastFallbackError}`);
}
