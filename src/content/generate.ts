import type { Env, NarrationSegment, StageActor } from "../types";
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

export interface GeneratedContent {
  title: string;
  subtitle: string;
  topicKey: string;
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
interface RawPlan { title?: unknown; subtitle?: unknown; segments?: unknown; }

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
function normalizeActor(raw:unknown,index:number):StageActor {
  const rec=raw&&typeof raw==="object"?(raw as Record<string,unknown>):{};
  const x=Number(rec.x);
  return {
    x:Number.isFinite(x)?Math.min(0.9,Math.max(0.1,x)):0.3+index*0.2,
    pose:pick(POSES,rec.pose,"stand"),
    arms:pick(ARMS,rec.arms,"down"),
    motion:pick(MOTIONS,rec.motion,"still"),
    face:pick(FACES,rec.face,"right"),
  };
}
function normalizeStage(raw:unknown):{actors:StageActor[];props:string[]} {
  const rec=raw&&typeof raw==="object"?(raw as Record<string,unknown>):{};
  const actors=Array.isArray(rec.actors)
    ?rec.actors.slice(0,MAX_ACTORS).map((a,i)=>normalizeActor(a,i)):[];
  const props=Array.isArray(rec.props)
    ?rec.props.map((p)=>typeof p==="string"?p.trim().toLowerCase():"")
      .filter((p)=>(PROPS as readonly string[]).includes(p)).slice(0,MAX_PROPS):[];
  return {actors:actors.length?actors:[normalizeActor({},0)],props};
}
function normalizeSegments(input:unknown):NarrationSegment[]|null {
  if(!Array.isArray(input))return null;
  const out:NarrationSegment[]=[];
  for(const item of input.slice(0,MAX_SEGMENTS)){
    if(!item||typeof item!=="object")continue;
    const rec=item as Record<string,unknown>;
    const text=typeof rec.text==="string"?rec.text.trim():"";
    if(!text)continue;
    const stage=normalizeStage(rec);
    out.push({moveIndex:0,text,actors:stage.actors,props:stage.props});
  }
  return out.length<MIN_SEGMENTS?null:out;
}

function buildPrompt(opts:GenerateOptions):string {
  const minWords=Math.round(opts.targetSeconds*2.2);
  const maxWords=Math.round(opts.targetSeconds*3.0);
  return `You are the writer and director for a daily chess storytelling channel.

Tell ONE story about chess. It can be real history, a legend, a player's life, or an original fiction. It must be about chess, but it does NOT need to describe moves or a board.

STORY TYPE: ${opts.angle.label}
${opts.angle.direction}

NOVELTY NUDGE: ${opts.seed}
Treat this as a nudge, not a cage.

Do not reuse any of these already-published titles:
${opts.recentTitles.slice(0,40).map((t)=>`- ${t}`).join("\n")||"- (none yet)"}

For every segment you also direct the animation. Two stick figures act out what the narrator is saying. Match the acting to the words — if someone walks out, use motion "walk"; if the crowd reacts, add the "crowd" prop; if someone is thinking, use arms "chin".

Allowed values, use nothing else:
- pose: stand, sit, lean, slump, cheer
- arms: down, reach, up, crossed, chin, point
- motion: still, bob, sway, walk, hop, tremble
- face: left, right
- props: table, board, clock, crowd, bubble

Return ONLY a JSON object, no prose, no markdown fence:
{
  "title": "max 60 chars, specific, no clickbait",
  "subtitle": "max 90 chars",
  "segments": [
    {
      "text": "one or two spoken sentences",
      "actors": [
        { "x": 0.30, "pose": "sit", "arms": "reach", "motion": "bob", "face": "right" }
      ],
      "props": ["table", "board"]
    }
  ]
}

Rules:
- segments: ${MIN_SEGMENTS} to ${MAX_SEGMENTS} items.
- Total narration: ${minWords} to ${maxWords} words. Roughly ${opts.targetSeconds} seconds of speech.
- The FIRST segment must hook the listener in one sentence. No "welcome", no "in this video".
- actors: 1 to ${MAX_ACTORS} per segment. x is 0.1 to 0.9, left to right.
- props: 0 to ${MAX_PROPS} per segment.
- Vary the staging between segments. Do not repeat the same actors and props for the whole story.
- Never invent a historical fact and present it as real. If it is a legend, say so. If it is fiction, do not name real people.
- No markdown, no emoji, no stage directions inside the text.`;
}

const FALLBACK_STORY:Array<{text:string;actors:StageActor[];props:string[]}>= [
{text:"In a crowded hall in 1851, a young man sat down at a chessboard with nothing to lose.",actors:[{x:0.3,pose:"sit",arms:"reach",motion:"bob",face:"right"},{x:0.7,pose:"sit",arms:"reach",motion:"bob",face:"left"}],props:["table","board","crowd"]},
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
{text:"For years afterward, people argued about who he was. Nobody ever proved it.",actors:[{x:0.5,pose:"stand",arms:"crossed",motion:"still",face:"right"}],props:["bubble"]},
];

function fallbackContent():GeneratedContent {
  return {title:"The man who walked out",subtitle:"A chess story with no name attached",
    topicKey:"the-man-who-walked-out",
    segments:FALLBACK_STORY.map((s)=>({moveIndex:0,...s})),
    contentSource:"fallback",attempts:0};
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
    const title=typeof raw.title==="string"?raw.title.trim():"";
    if(!title||title.length>90){feedback="title missing or longer than 90 characters";continue;}
    const near=closest(title,opts.recentTitles);
    if(near.score>=SIMILARITY_LIMIT){
      feedback=`title "${title}" is too close to the already-published "${near.title}"`;continue;
    }
    const segments=normalizeSegments(raw.segments);
    if(!segments){feedback=`segments must be ${MIN_SEGMENTS} to ${MAX_SEGMENTS} objects with a text field`;continue;}
    const subtitle=typeof raw.subtitle==="string"?raw.subtitle.trim().slice(0,120):"";
    return {title,subtitle,topicKey:slugify(title),segments,
      contentSource:"llm",attempts:attempt+1};
  }
  console.warn(`generate: falling back after ${MAX_ATTEMPTS} attempts — last reason: ${feedback}`);
  return fallbackContent();
}
