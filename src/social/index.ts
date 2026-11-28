import type { Env } from "../types";
import { PLATFORMS, type PlatformId } from "../platforms";
import { decryptToken } from "../crypto";
import type { PublishContext, PublishResult, VideoForPost } from "./types";
import * as facebook from "./facebook";
import * as instagram from "./instagram";
import * as threads from "./threads";
import * as tiktok from "./tiktok";
import * as x from "./x";
import * as youtube from "./youtube";

type Publisher = (ctx: PublishContext) => Promise<PublishResult>;

const MODULES: Record<PlatformId, Publisher> = {
  facebook: facebook.publish,
  instagram: instagram.publish,
  threads: threads.publish,
  tiktok: tiktok.publish,
  x: x.publish,
  youtube: youtube.publish,
};

interface VideoRow {
  id: string;
  title: string;
  subtitle: string;
  duration_sec: number;
  variants: string;
  review_status: string;
}

interface AccountRow {
  platform: string;
  external_id: string | null;
  access_token: string;
  extra: string;
}

function pickVariant(video: VideoRow, variant: string): string | null {
  let parsed: Record<string, string | null>;
  try {
    parsed = JSON.parse(video.variants) as Record<string, string | null>;
  } catch {
    return null;
  }
  return parsed[variant] ?? parsed.landscape ?? null;
}

async function recordPost(
  env: Env,
  videoId: string,
  platform: string,
  status: string,
  platformPostId: string | null,
  url: string | null,
  error: string | null,
): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO posts (id, video_id, platform, status, platform_post_id, post_url, error, attempts, posted_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON CONFLICT(video_id, platform) DO UPDATE SET
       status = excluded.status,
       platform_post_id = excluded.platform_post_id,
       post_url = excluded.post_url,
       error = excluded.error,
       attempts = posts.attempts + 1,
       posted_at = excluded.posted_at`,
  )
    .bind(
      crypto.randomUUID(),
      videoId,
      platform,
      status,
      platformPostId,
      url,
      error,
      status === "posted" ? now : null,
      now,
    )
    .run();
}

/**
 * Posts one approved video to every connected platform.
 * A failure on one platform never blocks the others.
 */
export async function postVideoForVideo(
  env: Env,
  videoId: string,
): Promise<Record<string, unknown>> {
  const video = await env.DB.prepare("SELECT * FROM videos WHERE id = ?")
    .bind(videoId)
    .first<VideoRow>();

  if (!video) throw new Error(`unknown video ${videoId}`);
  if (video.review_status !== "approved") {
    return { skipped: `video is ${video.review_status}, not approved` };
  }

  const accounts = await env.DB.prepare(
    "SELECT platform, external_id, access_token, extra FROM social_accounts",
  ).all<AccountRow>();

  const byPlatform = new Map<string, AccountRow>();
  for (const row of accounts.results ?? []) byPlatform.set(row.platform, row);

  const passphrase = env.TOKEN_ENCRYPTION_KEY;
  if (!passphrase) throw new Error("TOKEN_ENCRYPTION_KEY is not set");

  const results: Record<string, unknown> = {};

  for (const platform of PLATFORMS) {
    const account = byPlatform.get(platform.id);
    if (!account) {
      results[platform.id] = { status: "not_connected" };
      continue;
    }

    const existing = await env.DB.prepare(
      "SELECT status, post_url FROM posts WHERE video_id = ? AND platform = ?",
    )
      .bind(videoId, platform.id)
      .first<{ status: string; post_url: string | null }>();

    if (existing && existing.status === "posted") {
      results[platform.id] = { status: "already_posted", url: existing.post_url };
      continue;
    }

    const variantKey = pickVariant(video, platform.variant);
    if (!variantKey) {
      results[platform.id] = { status: "skipped", reason: `${platform.variant} variant missing` };
      continue;
    }

    try {
      const accessToken = await decryptToken(passphrase, account.access_token);

      let extra: Record<string, unknown> = {};
      try {
        extra = JSON.parse(account.extra) as Record<string, unknown>;
      } catch {
        extra = {};
      }

      const forPost: VideoForPost = {
        id: video.id,
        title: video.title,
        subtitle: video.subtitle,
        durationSec: video.duration_sec,
        variants: JSON.parse(video.variants) as VideoForPost["variants"],
      };

      const outcome = await MODULES[platform.id]({
        env,
        accessToken,
        externalId: account.external_id,
        extra,
        video: forPost,
        mediaUrl: `${env.PUBLIC_BASE_URL}/media/${variantKey}`,
        fileName: `${video.id}-${platform.variant}.mp4`,
      });

      await recordPost(env, videoId, platform.id, "posted", outcome.id, outcome.url ?? null, null);
      results[platform.id] = { status: "posted", url: outcome.url };
    } catch (err) {
      const message = (err as Error).message;
      await recordPost(env, videoId, platform.id, "failed", null, null, message);
      results[platform.id] = { status: "failed", error: message };
    }
  }

  return results;
}
