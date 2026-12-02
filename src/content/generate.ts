import type { Env, NarrationSegment, StageActor, StoryCharacter } from "../types";
import type { Angle } from "./angles";
import { validateLine } from "./validate";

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
  targetSeconds: number;
}
interface RawPlan { title?: unknown; subtitle?: unknown; cast?: unknown; startFen?: unknown; moves?: unknown; segments?: unknown; }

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
Do not reuse these published titles:
${opts.recentTitles.slice(0,40).map((t)=>`- ${t}`).join("\n")||"- (none yet)"}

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
  required: ["title", "subtitle", "startFen", "moves", "cast", "segments"]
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

const CURATED_MOVES = [
  "e4","e5","Nf3","Nc6","Bb5","a6","Ba4","Nf6","O-O","Be7",
  "Re1","b5","Bb3","d6","c3","O-O","h3","Nb8","d4","Nbd7",
  "Nbd2","Bb7","Bc2","Re8",
] as const;

const CURATED_SCENES = [
  ["A chess game reveals more than a sequence of tactics.","It shows how patience shapes each decision."],
  ["Both players begin by claiming useful central space.","Those early choices influence every later plan."],
  ["The first knight develops and supports the center.","Development matters because active pieces work together."],
  ["Black answers in kind and protects the central balance.","Neither side should rush before the position is ready."],
  ["The bishop pins attention toward the opposing king.","A familiar idea can still create difficult questions."],
  ["A pawn move challenges the bishop and gains room.","The retreat keeps the piece active without forcing matters."],
  ["The second bishop settles on a useful diagonal.","Small improvements prepare the pieces for coordinated play."],
  ["Black develops a knight and increases central control.","The position remains balanced, but its plans are changing."],
  ["White castles and places the king beyond the center.","King safety allows the rooks to join the struggle."],
  ["The opposing bishop develops while keeping the position flexible.","Both sides finish important opening tasks before expanding."],
  ["A rook takes the open file and supports the center.","The quiet move connects pieces instead of seeking instant drama."],
  ["Black gains queenside space and asks the bishop a question.","Every pawn advance creates opportunities as well as weaknesses."],
  ["The bishop returns to a strong diagonal near the center.","Its influence can matter even when it makes no capture."],
  ["A pawn supports the center and opens a development route.","The position rewards preparation more than premature attacks."],
  ["White reinforces the middle before choosing a larger plan.","Central stability gives the pieces room to coordinate."],
  ["Black castles too, bringing the king to safety.","With both kings secure, the middlegame plans become clearer."],
  ["A quiet pawn move gives the king extra breathing room.","It also asks Black to decide how to continue."],
  ["The knight retreats to a stable and useful square.","A temporary step backward can improve the whole position."],
  ["White advances in the center and opens new lines.","The change in pawn structure gives both sides fresh decisions."],
  ["Black develops another piece and contests central influence.","The game remains a lesson in timing and coordination."],
];

function curatedFallback(opts: GenerateOptions, attempts: number): GeneratedContent {
  const validation = validateLine(null, [...CURATED_MOVES]);
  if (!validation.ok || !validation.positions) {
    throw new Error("Internal curated chess line failed validation; refusing to create a video.");
  }
  const targetSeconds = Math.round(opts.targetSeconds);
  const segmentCount = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, Math.ceil(targetSeconds / 7.5)));
  const hash = [...opts.seed].reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 7);
  const suffix = hash.toString(36).toUpperCase().slice(0, 5);
  const title = `A Quiet Chess Lesson ${suffix}`;
  const cast: StoryCharacter[] = [
    { id: "hero", color: "#f6821f", height: 1 },
    { id: "rival", color: "#4a9eda", height: 1.05 },
  ];
  const segments: NarrationSegment[] = Array.from({ length: segmentCount }, (_, index) => {
    const moveIndex = Math.round((index / Math.max(1, segmentCount - 1)) * CURATED_MOVES.length);
    const pair = CURATED_SCENES[index % CURATED_SCENES.length];
    const environment = ENVIRONMENTS[index % ENVIRONMENTS.length];
    const shot = SHOTS[index % SHOTS.length];
    return {
      moveIndex,
      text: pair.join(" "),
      fen: validation.positions![moveIndex],
      actors: [
        { id: "hero", x: 0.3, pose: index % 3 === 0 ? "lean" : "stand", arms: index % 2 === 0 ? "point" : "chin", motion: "still", face: "right" },
        { id: "rival", x: 0.7, pose: "stand", arms: "down", motion: "still", face: "left" },
      ],
      props: ["board", "table"],
      environment,
      camera: { shot, focus: index % 2 === 0 ? 0.4 : 0.6 },
    };
  });
  return {
    title,
    subtitle: "A carefully checked illustrative opening and a lesson in patient development",
    topicKey: slugify(title),
    cast,
    segments,
    startFen: null,
    moves: [...CURATED_MOVES],
    contentSource: "curated",
    attempts,
  };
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
    return {title,subtitle,topicKey:slugify(title),cast,segments,startFen,moves,
      contentSource:"llm",attempts:attempt+1};
  }
  console.error(`generate: failed after ${MAX_ATTEMPTS} attempts — last reason: ${feedback}`);
  console.error("generate: AI attempts exhausted; using locally validated curated chess content", feedback);\n  return curatedFallback(safeOpts, MAX_ATTEMPTS);
}
