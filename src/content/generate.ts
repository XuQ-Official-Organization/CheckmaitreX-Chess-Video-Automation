import type { Env, NarrationSegment, StageActor, StoryCharacter } from "../types";
import type { Angle } from "./angles";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_ATTEMPTS = 4;
const MAX_SEGMENTS = 20;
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
  contentSource: "llm" | "fallback";
  attempts: number;
}
export interface GenerateOptions {
  angle: Angle;
  seed: string;
  recentTitles: string[];
  targetSeconds: number;
}
interface RawPlan { title?: unknown; subtitle?: unknown; cast?: unknown; segments?: unknown; }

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
function normalizeSegments(input:unknown,cast:StoryCharacter[]):NarrationSegment[]|null {
  if(!Array.isArray(input))return null;
  const out:NarrationSegment[]=[];
  for(const item of input.slice(0,MAX_SEGMENTS)){
    if(!item||typeof item!=="object")continue;
    const rec=item as Record<string,unknown>; const text=typeof rec.text==="string"?rec.text.trim():"";
    if(!text)continue;
    const stage=normalizeStage(rec,cast);
    out.push({moveIndex:0,text,actors:stage.actors,props:stage.props,environment:stage.environment,camera:stage.camera});
  }
  return out.length<MIN_SEGMENTS?null:out;
}

function validatePlan(raw: RawPlan, targetSeconds: number): string | null {
  if (typeof raw.title !== "string" || raw.title.trim().length < 8 || raw.title.trim().length > 60) {
    return "title must contain 8 to 60 characters";
  }
  if (typeof raw.subtitle !== "string" || raw.subtitle.trim().length < 8 || raw.subtitle.trim().length > 90) {
    return "subtitle must contain 8 to 90 characters";
  }
  if (!Array.isArray(raw.cast) || raw.cast.length < 1 || raw.cast.length > 6) {
    return "cast must contain 1 to 6 characters";
  }
  const ids = new Set<string>();
  for (const item of raw.cast) {
    if (!item || typeof item !== "object") return "each cast member must be an object";
    const rec = item as Record<string, unknown>;
    if (typeof rec.id !== "string" || !/^[a-z0-9_-]{1,24}$/.test(rec.id.trim())) return "cast member has an invalid id";
    const id = rec.id.trim().toLowerCase();
    if (ids.has(id)) return `duplicate cast id: ${id}`;
    ids.add(id);
    if (typeof rec.color !== "string" || !/^#[0-9a-fA-F]{6}$/.test(rec.color)) return `cast member ${id} has an invalid color`;
    const height = Number(rec.height);
    if (!Number.isFinite(height) || height < 0.65 || height > 1.5) return `cast member ${id} has an invalid height`;
  }
  if (!Array.isArray(raw.segments) || raw.segments.length < MIN_SEGMENTS || raw.segments.length > MAX_SEGMENTS) {
    return `segments must contain ${MIN_SEGMENTS} to ${MAX_SEGMENTS} items`;
  }
  let words = 0;
  const environments = new Set<string>();
  const shots = new Set<string>();
  for (let i = 0; i < raw.segments.length; i += 1) {
    const item = raw.segments[i];
    if (!item || typeof item !== "object") return `segment ${i + 1} must be an object`;
    const rec = item as Record<string, unknown>;
    if (typeof rec.text !== "string" || rec.text.trim().length < 20 || rec.text.trim().length > 500) {
      return `segment ${i + 1} narration must contain 20 to 500 characters`;
    }
    words += rec.text.trim().split(/\s+/).length;
    if (typeof rec.environment !== "string" || !(ENVIRONMENTS as readonly string[]).includes(rec.environment)) {
      return `segment ${i + 1} has an invalid or missing environment`;
    }
    environments.add(rec.environment);
    if (!rec.camera || typeof rec.camera !== "object") return `segment ${i + 1} is missing camera direction`;
    const camera = rec.camera as Record<string, unknown>;
    if (typeof camera.shot !== "string" || !(SHOTS as readonly string[]).includes(camera.shot)) {
      return `segment ${i + 1} has an invalid camera shot`;
    }
    const focus = Number(camera.focus);
    if (!Number.isFinite(focus) || focus < 0.15 || focus > 0.85) return `segment ${i + 1} has invalid camera focus`;
    shots.add(camera.shot);
    if (!Array.isArray(rec.actors) || rec.actors.length < 1 || rec.actors.length > MAX_ACTORS) {
      return `segment ${i + 1} must contain 1 to ${MAX_ACTORS} actors`;
    }
    for (const actor of rec.actors) {
      if (!actor || typeof actor !== "object") return `segment ${i + 1} contains an invalid actor`;
      const a = actor as Record<string, unknown>;
      if (typeof a.id !== "string" || !ids.has(a.id)) return `segment ${i + 1} references an unknown character`;
      const x = Number(a.x);
      if (!Number.isFinite(x) || x < 0.1 || x > 0.9) return `segment ${i + 1} has invalid actor placement`;
      if (!(POSES as readonly string[]).includes(String(a.pose))) return `segment ${i + 1} has invalid actor pose`;
      if (!(ARMS as readonly string[]).includes(String(a.arms))) return `segment ${i + 1} has invalid actor arms`;
      if (!(MOTIONS as readonly string[]).includes(String(a.motion))) return `segment ${i + 1} has invalid actor motion`;
      if (!(FACES as readonly string[]).includes(String(a.face))) return `segment ${i + 1} has invalid actor facing`;
    }
    if (!Array.isArray(rec.props) || rec.props.length > MAX_PROPS ||
        rec.props.some((p) => typeof p !== "string" || !(PROPS as readonly string[]).includes(p))) {
      return `segment ${i + 1} has invalid props`;
    }
  }
  const minWords = Math.round(targetSeconds * 1.8);
  const maxWords = Math.round(targetSeconds * 3.4);
  if (words < minWords || words > maxWords) return `narration word count ${words} is outside the expected range ${minWords}-${maxWords}`;
  if (environments.size < 2) return "storyboard must use at least two story-appropriate environments";
  if (shots.size < 2) return "storyboard must use at least two meaningful camera shot types";
  return null;
}

function buildPrompt(opts:GenerateOptions):string {
  const minWords=Math.round(opts.targetSeconds*2.2),maxWords=Math.round(opts.targetSeconds*3.0);
  return `You are the writer, storyboard artist and animation director for a daily chess storytelling channel.
STORY TYPE: ${opts.angle.label}
${opts.angle.direction}
NOVELTY NUDGE: ${opts.seed}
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
 "cast":[{"id":"hero","color":"#f6821f","height":1.0},{"id":"rival","color":"#4a9eda","height":1.05}],
 "segments":[{"text":"spoken narration","environment":"hall",
 "camera":{"shot":"medium","focus":0.4},
 "actors":[{"id":"hero","x":0.3,"pose":"sit","arms":"reach","motion":"still","face":"right"}],
 "props":["table","board"]}]
}
Rules:
- segments: ${MIN_SEGMENTS} to ${MAX_SEGMENTS}; each text has 1-2 spoken sentences.
- Total narration: ${minWords} to ${maxWords} words, approximately ${opts.targetSeconds} seconds.
- First segment hooks immediately. No welcome or video introduction.
- 1-3 actors and 0-3 props per segment. Actor ids must exist in cast.
- Vary scenes, environments, camera shots, actions and staging according to the story.
- Match visible actions to narration; no unrelated props or arbitrary scene changes.
- Do not invent historical facts. Label legends as legends; fiction must not be presented as fact.
- No stage directions inside narration text. Output valid JSON only.`;
}

const FALLBACK_STORY:Array<{text:string;actors:Array<Omit<StageActor,"id">>;props:string[]}>= [
{text:"In a crowded hall, two players take their places at a chessboard.",actors:[{x:0.3,pose:"sit",arms:"reach",motion:"bob",face:"right"},{x:0.7,pose:"sit",arms:"reach",motion:"bob",face:"left"}],props:["table","board","crowd"]},
{text:"Nobody in the room knew his name. Nobody expected him to last an hour.",actors:[{x:0.5,pose:"stand",arms:"down",motion:"still",face:"right"}],props:["crowd"]},
{text:"His opponent was famous, feared, and completely certain of the result.",actors:[{x:0.6,pose:"stand",arms:"crossed",motion:"still",face:"left"}],props:["crowd"]},
{text:"The first moves were ordinary. Quiet. Almost disappointing to the crowd.",actors:[{x:0.3,pose:"sit",arms:"reach",motion:"bob",face:"right"},{x:0.7,pose:"sit",arms:"reach",motion:"bob",face:"left"}],props:["table","board"]},
{text:"Then the young man did something no one in that hall had ever seen.",actors:[{x:0.35,pose:"lean",arms:"point",motion:"still",face:"right"}],props:["table","board"]},
{text:"He gave away a piece. Deliberately. Without a moment of hesitation.",actors:[{x:0.35,pose:"lean",arms:"reach",motion:"still",face:"right"}],props:["table","board"]},
{text:"The hall went silent. His opponent leaned forward and studied the board.",actors:[{x:0.65,pose:"lean",arms:"chin",motion:"still",face:"left"}],props:["table","board","crowd"]},
{text:"What followed was not a game of chess. It was a confession.",actors:[{x:0.5,pose:"stand",arms:"down",motion:"still",face:"right"}],props:["bubble"]},
{text:"Every move seemed to say the same thing: I have already seen how this ends.",actors:[{x:0.35,pose:"sit",arms:"reach",motion:"bob",face:"right"},{x:0.7,pose:"slump",arms:"down",motion:"still",face:"left"}],props:["table","board"]},
{text:"The famous man defended well. It did not matter.",actors:[{x:0.7,pose:"slump",arms:"down",motion:"tremble",face:"left"}],props:["clock"]},
{text:"Piece by piece, his position was taken apart in plain sight.",actors:[{x:0.3,pose:"sit",arms:"reach",motion:"bob",face:"right"},{x:0.7,pose:"slump",arms:"down",motion:"still",face:"left"}],props:["table","board"]},
{text:"The crowd stopped whispering. Some of them stopped breathing.",actors:[{x:0.5,pose:"stand",arms:"down",motion:"still",face:"right"}],props:["crowd"]},
{text:"By the end, the famous man was staring at a board he no longer understood.",actors:[{x:0.7,pose:"slump",arms:"chin",motion:"still",face:"left"}],props:["table","board"]},
{text:"He offered his hand before the final move was even played.",actors:[{x:0.35,pose:"stand",arms:"reach",motion:"still",face:"right"},{x:0.65,pose:"stand",arms:"reach",motion:"still",face:"left"}],props:[]},
{text:"The young man stood, bowed, and walked out before anyone could ask his name.",actors:[{x:0.5,pose:"stand",arms:"down",motion:"walk",face:"right"}],props:["crowd"]},
{text:"The encounter becomes a reminder that every game contains choices neither player can fully predict.",actors:[{x:0.5,pose:"stand",arms:"crossed",motion:"still",face:"right"}],props:["bubble"]},
];

function fallbackContent(attempts: number):GeneratedContent {
  const cast:StoryCharacter[]=[{id:"hero",color:"#f6821f",height:1},{id:"rival",color:"#4a9eda",height:1.05}];
  return {title:"A fictional chess encounter",subtitle:"Fallback narration because AI story generation failed",
    topicKey:"the-man-who-walked-out",cast,
    segments:FALLBACK_STORY.map((s,i)=>({moveIndex:0,text:s.text,
      actors:s.actors.map((a,j)=>({...a,id:j===0?"hero":"rival"})),
      props:s.props,environment:i<4?"hall":i<12?"arena":"street",
      camera:{shot:i%4===0?"wide":i%4===1?"medium":"two",focus:.5}})),
    contentSource:"fallback",attempts};
}

export async function generateContent(env:Env,opts:GenerateOptions):Promise<GeneratedContent> {
  let feedback="";
  for(let attempt=0;attempt<MAX_ATTEMPTS;attempt+=1){
    if(feedback)console.warn(`generate: attempt ${attempt} rejected — ${feedback}`);
    const temperature=Math.min(0.7+attempt*0.1,1.0);
    let raw:RawPlan|null=null;
    try{
      const res=(await env.AI.run(MODEL as never,{
        messages:[
          {role:"system",content:"You output only valid JSON. No markdown, no commentary."},
          {role:"user",content:buildPrompt(opts)},
        ],
        temperature,max_tokens:4096,
      } as never)) as unknown as {response?:string};
      raw=extractJson(res?.response??"");
    }catch(err){feedback=`the model call failed (${(err as Error).message})`;continue;}
    if(!raw){feedback="your reply was not parseable JSON";continue;}
    const validationError = validatePlan(raw, opts.targetSeconds);
    if (validationError) { feedback = validationError; continue; }
    const title=typeof raw.title==="string"?raw.title.trim():"";
    const near=closest(title,opts.recentTitles);
    if(near.score>=SIMILARITY_LIMIT){
      feedback=`title "${title}" is too close to the already-published "${near.title}"`;continue;
    }
    const cast=normalizeCast(raw.cast);
    const segments=normalizeSegments(raw.segments,cast);
    if(!segments){feedback=`segments must be ${MIN_SEGMENTS} to ${MAX_SEGMENTS} objects with a text field`;continue;}
    const subtitle=typeof raw.subtitle==="string"?raw.subtitle.trim(): "";
    return {title,subtitle,topicKey:slugify(title),cast,segments,
      contentSource:"llm",attempts:attempt+1};
  }
  console.warn(`generate: falling back after ${MAX_ATTEMPTS} attempts — last reason: ${feedback}`);
  return fallbackContent(MAX_ATTEMPTS);
}
