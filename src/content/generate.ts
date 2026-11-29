import type { Env, NarrationSegment } from "../types";
import type { Angle } from "./angles";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const MAX_ATTEMPTS = 4;
const MAX_SEGMENTS = 20;
const MIN_SEGMENTS = 8;
const SIMILARITY_LIMIT = 0.6;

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

const STOPWORDS = new Set(["the","a","an","and","or","of","in","on","to","for","with","is","are","how","why","what","your","you","it","that","this","from","at","by","as","be","when","not","his","her","their","was","were"]);
function tokens(value: string): Set<string> {
  return new Set(value.toLowerCase().replace(/[^a-z0-9\s]/g," ").split(/\s+/).filter((w)=>w.length>2&&!STOPWORDS.has(w)));
}
function similarity(a:string,b:string):number {
  const ta=tokens(a),tb=tokens(b); if(!ta.size||!tb.size)return 0;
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
function buildPrompt(opts:GenerateOptions):string {
  const minWords=Math.round(opts.targetSeconds*2.2),maxWords=Math.round(opts.targetSeconds*3.0);
  return `You are the writer for a daily chess storytelling channel.

Tell ONE story about chess. It can be real history, a legend, a player's life, or an original fiction. It must be about chess, but it does NOT need to describe moves or a board.

STORY TYPE: ${opts.angle.label}
${opts.angle.direction}

NOVELTY NUDGE: ${opts.seed}
Treat this as a nudge, not a cage. The only hard rule is that the result must be about chess.

Do not reuse any of these already-published titles:
${opts.recentTitles.slice(0,40).map((t)=>`- ${t}`).join("\n")||"- (none yet)"}

Return ONLY a JSON object, no prose, no markdown fence:
{
  "title": "max 60 chars, specific, no clickbait",
  "subtitle": "max 90 chars",
  "segments": ["first sentence", "second sentence"]
}

Rules:
- segments: ${MIN_SEGMENTS} to ${MAX_SEGMENTS} strings.
- Total length: ${minWords} to ${maxWords} words. That is roughly ${opts.targetSeconds} seconds of speech at a normal pace.
- The FIRST segment must hook the listener in one sentence. No "welcome", no "in this video", no throat-clearing.
- Each segment is one or two spoken sentences. Short is fine.
- Never invent a historical fact and present it as real. If it is a legend, say so. If it is fiction, do not name real people.
- No markdown, no emoji, no stage directions, no speaker labels.`;
}
function normalizeSegments(input:unknown):NarrationSegment[]|null {
  if(!Array.isArray(input))return null;
  const out:NarrationSegment[]=[];
  for(const item of input.slice(0,MAX_SEGMENTS)){
    if(typeof item!=="string")continue;
    const text=item.trim();if(text)out.push({moveIndex:0,text});
  }
  return out.length<MIN_SEGMENTS?null:out;
}
const FALLBACK_STORY=[
"In a crowded hall in 1851, a young man sat down at a chessboard with nothing to lose.",
"Nobody in the room knew his name. Nobody expected him to last an hour.",
"His opponent was famous, feared, and completely certain of the result.",
"The first moves were ordinary. Quiet. Almost disappointing to the crowd.",
"Then the young man did something no one in that hall had ever seen.",
"He gave away a piece. Deliberately. Without a moment of hesitation.",
"The hall went silent. His opponent leaned forward and studied the board.",
"What followed was not a game of chess. It was a confession.",
"Every move seemed to say the same thing: I have already seen how this ends.",
"The famous man defended well. It did not matter.",
"Piece by piece, his position was taken apart in plain sight.",
"The crowd stopped whispering. Some of them stopped breathing.",
"By the end, the famous man was staring at a board he no longer understood.",
"He offered his hand before the final move was even played.",
"The young man stood, bowed, and walked out before anyone could ask his name.",
"For years afterward, people argued about who he was. Nobody ever proved it.",
];
function fallbackContent():GeneratedContent {
  return {title:"The man who walked out",subtitle:"A chess story with no name attached",
    topicKey:"the-man-who-walked-out",
    segments:FALLBACK_STORY.map((text)=>({moveIndex:0,text})),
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
        temperature,max_tokens:3072,
      } as never)) as unknown as {response?:string};
      raw=extractJson(res?.response??"");
    }catch(err){feedback=`the model call failed (${(err as Error).message})`;continue;}
    if(!raw){feedback="your reply was not parseable JSON";continue;}
    const title=typeof raw.title==="string"?raw.title.trim():"";
    if(!title||title.length>90){feedback="title missing or longer than 90 characters";continue;}
    const near=closest(title,opts.recentTitles);
    if(near.score>=SIMILARITY_LIMIT){feedback=`title "${title}" is too close to the already-published "${near.title}"`;continue;}
    const segments=normalizeSegments(raw.segments);
    if(!segments){feedback=`segments must be ${MIN_SEGMENTS} to ${MAX_SEGMENTS} non-empty strings`;continue;}
    const subtitle=typeof raw.subtitle==="string"?raw.subtitle.trim().slice(0,120):"";
    return {title,subtitle,topicKey:slugify(title),segments,contentSource:"llm",attempts:attempt+1};
  }
  console.warn(`generate: falling back after ${MAX_ATTEMPTS} attempts — last reason: ${feedback}`);
  return fallbackContent();
}
