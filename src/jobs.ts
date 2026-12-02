import type { Env, RenderPayload, RenderResult, RenderSegment } from "./types";

import { pickAngle, noveltySeed } from "./content/angles";
import { generateContent } from "./content/generate";
import { findDuplicateContent, type ContentSnapshot } from "./content/duplicate";
import { isValidScheduleSlot } from "./schedule";

/** Manila is UTC+8, with no daylight saving. */
export function manilaDay(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function dayIndex(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/** The payload as stored in D1 — RenderPayload plus the fields the video row needs. */
export interface StoredPayload extends RenderPayload {
  contentSource: "llm" | "curated";
  seed: string;
}

export interface StartJobResult {
  day: string;
  status: "ready" | "already_rendering" | "already_published";
  jobId?: string;
  payload?: StoredPayload;
}

function isValidVideoPayload(payload: StoredPayload): boolean {
  return (payload.contentSource === "llm" || payload.contentSource === "curated")
    && typeof payload.caption === "string" && payload.caption.trim().length >= 30
    && Array.isArray(payload.moves) && payload.moves.length >= 4 && payload.moves.length <= 40
    && Array.isArray(payload.segments) && payload.segments.length >= 8 && payload.segments.length <= 40
    && payload.segments.every((segment) =>
      Boolean(segment && typeof segment === "object")
      && Number.isInteger(segment.moveIndex)
      && typeof segment.fen === "string"
      && segment.fen.trim().length > 0
      && typeof segment.text === "string"
      && segment.text.trim().length > 0
    );
}

export async function startJob(env: Env, slot: number, scheduledDay?: string): Promise<StartJobResult> {
  if (!isValidScheduleSlot(slot)) throw new Error("slot must be 0, 1, 2 or 3");
  const day = scheduledDay ?? manilaDay();
  // Recovery runs must retain the original Manila schedule date. Reject malformed
  // dates rather than silently assigning a delayed slot to today's date.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)
      || !Number.isFinite(Date.parse(`${day}T00:00:00Z`))
      || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) {
    throw new Error("scheduled day must be a valid YYYY-MM-DD date");
  }

  const scheduledNow = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO scheduled_slots (day, slot, status, attempts, created_at, updated_at)
     VALUES (?, ?, 'queued', 0, ?, ?)
     ON CONFLICT(day, slot) DO NOTHING`,
  ).bind(day, slot, scheduledNow, scheduledNow).run();

  const schedule = await env.DB.prepare(
    "SELECT status FROM scheduled_slots WHERE day = ? AND slot = ?",
  ).bind(day, slot).first<{ status: string }>();
  if (schedule?.status === "published") {
    return { day, status: "already_published" };
  }

  // Video generation is independent of social publishing. Existing video rows
  // are metadata only; the render job payload is reused for artifact regeneration.
  const existingVideo = await env.DB.prepare(
    `SELECT id FROM videos WHERE day = ? AND slot = ?`,
  )
    .bind(day, slot)
    .first<{ id: string }>();

  const existing = await env.DB.prepare(
    "SELECT id, day, payload, status, updated_at FROM render_jobs WHERE day = ? AND slot = ?",
  )
    .bind(day, slot)
    .first<{ id: string; day: string; payload: string; status: string; updated_at: string }>();

  if (existingVideo && !existing) {
    throw new Error(
      "A rendered video exists but its original render job is missing; refusing to create a duplicate.",
    );
  }

  if (existing) {
    if (!existing.payload) {
      throw new Error("The saved render job has no payload; refusing to create a duplicate.");
    }
    if (existing.status === "pending") {
      const lastUpdated = Date.parse(existing.updated_at);
      const ageMs = Date.now() - lastUpdated;
      // The renderer has a 60-minute timeout. Treat a pending job as active
      // for 75 minutes, then recover it if the runner disappeared without
      // reporting a failure (for example, a cancelled Actions run).
      if (Number.isFinite(lastUpdated) && ageMs < 75 * 60 * 1000) {
        return { day: existing.day, status: "already_rendering", jobId: existing.id };
      }
    }

    // Reuse the original generated script and chess-scene payload on render retry.
    // Local narration is synthesized by the renderer, not by the Worker.
    const payload = JSON.parse(existing.payload) as StoredPayload;
    if (!isValidVideoPayload(payload)) {
      throw new Error("Refusing to render a legacy fallback or incomplete video payload.");
    }
    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE render_jobs SET status = 'pending', error = NULL, updated_at = ? WHERE id = ?",
      ).bind(now, existing.id),
      env.DB.prepare(
        "UPDATE scheduled_slots SET status = 'rendering', job_id = ?, last_error = NULL, updated_at = ? WHERE day = ? AND slot = ?",
      ).bind(existing.id, now, day, slot),
    ]);

    return { day: existing.day, status: "ready", jobId: existing.id, payload };
  }

  const angle = pickAngle(day, slot);
  const seed = noveltySeed(dayIndex(day), slot);

  const recent = await env.DB.prepare(
    `SELECT title, subtitle, payload FROM (
       SELECT r.title, r.subtitle, r.payload, r.created_at FROM render_jobs r
       WHERE r.status IN ('pending', 'done')
       UNION ALL
       SELECT v.title, v.subtitle, NULL AS payload, v.created_at FROM videos v
       WHERE NOT EXISTS (SELECT 1 FROM render_jobs r WHERE r.id = v.id)
     ) ORDER BY created_at DESC LIMIT 100`,
  ).all<{ title: string; subtitle: string; payload: string | null }>();
  const recentContent: ContentSnapshot[] = (recent.results ?? []).map((row) => {
    let saved: Record<string, unknown> = {};
    try { saved = row.payload ? JSON.parse(row.payload) as Record<string, unknown> : {}; } catch { /* legacy video */ }
    return { title: row.title, subtitle: row.subtitle,
      caption: typeof saved.caption === "string" ? saved.caption : `${row.title} ${row.subtitle}`,
      moves: Array.isArray(saved.moves) ? saved.moves.filter((move): move is string => typeof move === "string") : [],
      segments: Array.isArray(saved.segments) ? saved.segments as Array<{ text?: string }> : [] };
  });
  const recentTitles = recentContent.map((row) => row.title);

  await env.DB.prepare(
    "UPDATE scheduled_slots SET status = 'generating', attempts = attempts + CASE WHEN status = 'dispatching' THEN 0 ELSE 1 END, last_error = NULL, updated_at = ? WHERE day = ? AND slot = ?",
  ).bind(new Date().toISOString(), day, slot).run();

  let content: Awaited<ReturnType<typeof generateContent>>;
  try {
    content = await generateContent(env, {
      angle,
      seed,
      recentTitles,
      recentContent,
      targetSeconds: Number(env.TARGET_DURATION_SEC) || 150,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await env.DB.prepare(
      "UPDATE scheduled_slots SET status = 'failed', last_error = ?, updated_at = ? WHERE day = ? AND slot = ?",
    ).bind(message.slice(0, 2000), new Date().toISOString(), day, slot).run();
    throw error;
  }

  const jobId = crypto.randomUUID();
  const segments: RenderSegment[] = content.segments;

  const payload: StoredPayload = {
    jobId,
    title: content.title,
    subtitle: content.subtitle,
    caption: content.caption,
    brand: env.BRAND_NAME,
    startFen: content.startFen,
    moves: content.moves,
    cast: content.cast,
    segments,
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

  await env.DB.prepare(
    "UPDATE scheduled_slots SET status = 'rendering', job_id = ?, last_error = NULL, updated_at = ? WHERE day = ? AND slot = ?",
  ).bind(jobId, now, day, slot).run();

  return { day, status: "ready", jobId, payload };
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
  if (job.status !== "pending") {
    throw new Error(`job cannot be completed from status "${String(job.status)}"`);
  }

  const payload = JSON.parse(String(job.payload)) as StoredPayload;
  if (!isValidVideoPayload(payload)) {
    throw new Error("Refusing to complete a legacy fallback or incomplete video payload.");
  }
  const recentRows = await env.DB.prepare(
    `SELECT title, subtitle, payload FROM (
       SELECT r.title, r.subtitle, r.payload, r.created_at FROM render_jobs r
       WHERE r.id != ? AND r.status IN ('pending', 'done')
       UNION ALL
       SELECT v.title, v.subtitle, NULL AS payload, v.created_at FROM videos v
       WHERE v.id != ? AND NOT EXISTS (SELECT 1 FROM render_jobs r WHERE r.id = v.id)
     ) ORDER BY created_at DESC LIMIT 100`,
  ).bind(jobId, jobId).all<{ title: string; subtitle: string; payload: string | null }>();
  const priorContent: ContentSnapshot[] = (recentRows.results ?? []).map((row) => {
    let saved: Record<string, unknown> = {};
    try { saved = row.payload ? JSON.parse(row.payload) as Record<string, unknown> : {}; } catch { /* legacy video */ }
    return { title: row.title, subtitle: row.subtitle,
      caption: typeof saved.caption === "string" ? saved.caption : `${row.title} ${row.subtitle}`,
      moves: Array.isArray(saved.moves) ? saved.moves.filter((move): move is string => typeof move === "string") : [],
      segments: Array.isArray(saved.segments) ? saved.segments as Array<{ text?: string }> : [] };
  });
  const duplicate = findDuplicateContent(payload, priorContent);
  if (duplicate) throw new Error(`Duplicate content blocked before video approval/publication: ${duplicate}`);

  const qa = result.quality;
  const expectedSegments = Array.isArray(payload.segments) ? payload.segments.length : 0;
  const validQa = qa?.status === "PASS"
    && qa.landscape?.width === 1920 && qa.landscape?.height === 1080
    && qa.vertical?.width === 1080 && qa.vertical?.height === 1920
    && qa.landscape.audio === true && qa.vertical.audio === true
    && qa.landscape.fps === payload.fps && qa.vertical.fps === payload.fps
    && Math.abs(qa.landscape.durationSec - result.durationSec) <= 0.75
    && Math.abs(qa.vertical.durationSec - result.durationSec) <= 0.75
    && (result.durationSec > payload.verticalShortMaxSec
      ? typeof result.variants?.verticalShort === "string"
        && result.variants.verticalShort === "vertical_short.mp4"
        && qa.verticalShort?.width === 1080 && qa.verticalShort?.height === 1920
        && qa.verticalShort?.fps === payload.fps && qa.verticalShort?.audio === true
        && qa.verticalShort.durationSec > 0
        && qa.verticalShort.durationSec <= payload.verticalShortMaxSec + 0.5
      : result.variants?.verticalShort == null)
    && result.variants?.landscape === "landscape.mp4"
    && result.variants?.vertical === "vertical.mp4"
    && Number.isFinite(result.durationSec) && result.durationSec >= 60 && result.durationSec <= 300
    && result.segmentCount === expectedSegments && expectedSegments >= 8 && expectedSegments <= 40
    && Number.isFinite(result.sizeBytes) && result.sizeBytes > 0;
  if (!validQa) throw new Error("Video QA failed: refusing to complete or auto-approve an unverified render.");
  const reviewStatus = env.AUTO_APPROVE === "true" ? "approved" : "pending";
  const now = new Date().toISOString();

  // The legacy r2_key column is retained for existing D1 compatibility.
  // It stores the canonical landscape artifact filename, not an object-storage key.
  const committed = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO videos
         (id, day, slot, angle, topic_key, title, subtitle, r2_key, variants,
          duration_sec, size_bytes, ply_count, content_source, seed, review_status, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM render_jobs WHERE id = ? AND status = 'pending')
       ON CONFLICT(day, slot) DO UPDATE SET
         r2_key = excluded.r2_key,
         variants = excluded.variants,
         duration_sec = excluded.duration_sec,
         size_bytes = excluded.size_bytes,
         ply_count = excluded.ply_count`,
    ).bind(
      jobId, job.day, job.slot, job.angle, job.topic_key, job.title, job.subtitle,
      result.variants.landscape, JSON.stringify(result.variants), result.durationSec,
      result.sizeBytes, payload.moves.length, payload.contentSource, payload.seed,
      reviewStatus, now, jobId,
    ),
    env.DB.prepare(
      "UPDATE render_jobs SET status = 'done', error = NULL, updated_at = ? WHERE id = ? AND status = 'pending'",
    ).bind(now, jobId),
    env.DB.prepare(
      "UPDATE scheduled_slots SET status = 'completed', last_error = NULL, updated_at = ? WHERE day = ? AND slot = ?",
    ).bind(now, String(job.day), Number(job.slot)),
  ]);
  if (committed[1]?.meta?.changes !== 1) {
    throw new Error("Render job changed state before completion could be committed.");
  }

  return { videoId: jobId, reviewStatus };
}

export async function failJob(env: Env, jobId: string, error: string): Promise<void> {
  const now = new Date().toISOString();
  const message = error.slice(0, 2000);
  await env.DB.batch([
    env.DB.prepare("UPDATE render_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(message, now, jobId),
    env.DB.prepare(
      `UPDATE scheduled_slots SET status = 'failed', last_error = ?, updated_at = ?
       WHERE (day, slot) = (SELECT day, slot FROM render_jobs WHERE id = ?)`,
    ).bind(message, now, jobId),
  ]);
}
