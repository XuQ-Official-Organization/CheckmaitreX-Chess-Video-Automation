import type { Env, RenderPayload, RenderResult, RenderSegment } from "./types";
import { pickAngle, noveltySeed } from "./content/angles";
import { generateContent } from "./content/generate";
import { synthesize } from "./content/voiceover";

/** Manila is UTC+8, with no daylight saving. */
export function manilaDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function dayIndex(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/** The payload as stored in D1 — RenderPayload plus the fields the video row needs. */
export interface StoredPayload extends RenderPayload {
  contentSource: "llm" | "fallback";
  seed: string;
}

export interface StartJobResult {
  status: "ready" | "already_rendering" | "already_published";
  jobId?: string;
  payload?: StoredPayload;
}

export async function startJob(env: Env, slot: number): Promise<StartJobResult> {
  const day = manilaDay();

  const published = await env.DB.prepare("SELECT id FROM videos WHERE day = ? AND slot = ?")
    .bind(day, slot)
    .first<{ id: string }>();
  if (published) return { status: "already_published", jobId: published.id };

  const existing = await env.DB.prepare(
    "SELECT id, payload, status FROM render_jobs WHERE day = ? AND slot = ?",
  )
    .bind(day, slot)
    .first<{ id: string; payload: string; status: string }>();

  if (existing && existing.status !== "failed") {
    return {
      status: "already_rendering",
      jobId: existing.id,
      payload: JSON.parse(existing.payload) as StoredPayload,
    };
  }

  const angle = pickAngle(slot);
  const seed = noveltySeed(dayIndex(day), slot);

  const recent = await env.DB.prepare("SELECT title FROM videos ORDER BY created_at DESC LIMIT 40")
    .all<{ title: string }>();
  const recentTitles = (recent.results ?? []).map((row) => row.title);

  const content = await generateContent(env, {
    angle,
    seed,
    recentTitles,
    targetSeconds: Number(env.TARGET_DURATION_SEC) || 240,
  });

  const jobId = crypto.randomUUID();
  const segments: RenderSegment[] = [];

  for (let i = 0; i < content.segments.length; i += 1) {
    const segment = content.segments[i];
    const audio = await synthesize(env, segment.text);
    const audioKey = `audio/${jobId}/${String(i).padStart(2, "0")}.mp3`;
    await env.VIDEOS.put(audioKey, audio, {
      httpMetadata: { contentType: "audio/mpeg" },
    });
    segments.push({ ...segment, audioKey });
  }

  const payload: StoredPayload = {
    jobId,
    title: content.title,
    subtitle: content.subtitle,
    brand: env.BRAND_NAME,
    startFen: content.startFen,
    moves: content.moves,
    segments,
    outputPrefix: `videos/${jobId}`,
    width: Number(env.VIDEO_WIDTH) || 1920,
    height: Number(env.VIDEO_HEIGHT) || 1080,
    fps: Number(env.FPS) || 30,
    verticalShortMaxSec: Number(env.VERTICAL_SHORT_MAX_SEC) || 175,
    contentSource: content.contentSource,
    seed,
  };

  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO render_jobs (id, day, slot, angle, topic_key, title, subtitle, payload, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       payload = excluded.payload,
       status = 'pending',
       error = NULL,
       updated_at = excluded.updated_at`,
  )
    .bind(
      jobId,
      day,
      slot,
      angle.id,
      content.topicKey,
      content.title,
      content.subtitle,
      JSON.stringify(payload),
      now,
      now,
    )
    .run();

  return { status: "ready", jobId, payload };
}

export async function completeJob(
  env: Env,
  jobId: string,
  result: RenderResult,
): Promise<{ videoId: string; reviewStatus: string }> {
  const job = await env.DB.prepare("SELECT * FROM render_jobs WHERE id = ?")
    .bind(jobId)
    .first<Record<string, unknown>>();
  if (!job) throw new Error(`unknown job ${jobId}`);

  const payload = JSON.parse(String(job.payload)) as StoredPayload;
  const reviewStatus = env.AUTO_APPROVE === "true" ? "approved" : "pending";
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO videos
       (id, day, slot, angle, topic_key, title, subtitle, r2_key, variants,
        duration_sec, size_bytes, ply_count, content_source, seed, review_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(day, slot) DO UPDATE SET
       r2_key = excluded.r2_key,
       variants = excluded.variants,
       duration_sec = excluded.duration_sec,
       size_bytes = excluded.size_bytes,
       ply_count = excluded.ply_count`,
  )
    .bind(
      jobId,
      job.day,
      job.slot,
      job.angle,
      job.topic_key,
      job.title,
      job.subtitle,
      result.variants.landscape,
      JSON.stringify(result.variants),
      result.durationSec,
      result.sizeBytes,
      payload.moves.length,
      payload.contentSource,
      payload.seed,
      reviewStatus,
      now,
    )
    .run();

  await env.DB.prepare("UPDATE render_jobs SET status = 'done', error = NULL, updated_at = ? WHERE id = ?")
    .bind(now, jobId)
    .run();

  return { videoId: jobId, reviewStatus };
}

export async function failJob(env: Env, jobId: string, error: string): Promise<void> {
  await env.DB.prepare("UPDATE render_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?")
    .bind(error.slice(0, 2000), new Date().toISOString(), jobId)
    .run();
}
