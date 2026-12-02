import type { Env, RenderResult } from "./types";
import { startJob, completeJob, failJob, manilaDay } from "./jobs";
import { renderReviewPage } from "./review";
import { renderConnectPage } from "./connect";
import { beginOAuth, finishOAuth } from "./oauth";
import { getPublishAccounts } from "./token-refresh";
import { findPlatform } from "./platforms";
import { establishBrowserSession, getRequestToken } from "./auth";
import { DAILY_SCHEDULE_SLOTS, isValidScheduleSlot } from "./schedule";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function tokenFrom(request: Request, url: URL): string | null {
  return getRequestToken(request, url);
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorized(request: Request, env: Env, url: URL): boolean {
  if (!env.REVIEW_TOKEN) return false;
  const provided = tokenFrom(request, url);
  return provided !== null && safeEqual(provided, env.REVIEW_TOKEN);
}

function unauthorized(): Response {
  return json(
    {
      error: "unauthorized",
      hint: "use the x-api-token header or an authenticated browser session",
    },
    401,
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
    const method = request.method.toUpperCase();

    try {
      if (
        method === "GET" &&
        (path === "/connect" || path === "/review") &&
        url.searchParams.has("token")
      ) {
        if (!authorized(request, env, url)) return unauthorized();
        return establishBrowserSession(url, env.REVIEW_TOKEN!);
      }
      if (path === "/" && method === "GET") {
        return json({
          service: "chess-video-automation",
          brand: env.BRAND_NAME,
          day: manilaDay(),
          endpoints: [
            "/health",
            "/api/jobs?slot=0|1|2|3",
            "/api/jobs/:id",
            "/api/jobs/:id/complete",
            "/api/jobs/:id/fail",
            "/api/accounts",
            "/api/posts",
            "/jobs",
            "/videos",
            "/posts",
            "/review",
            "/connect",
            "/oauth/start/:platform",
            "/oauth/callback/:platform",
          ],
        });
      }

      if (path === "/health") return json({ ok: true, day: manilaDay() });

      if (path === "/api/schedules/register" && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const body = (await request.json().catch(() => ({}))) as { day?: string; slot?: number };
        const day = body.day;
        const slot = body.slot;
        if (typeof day !== "string"
            || !/^\d{4}-\d{2}-\d{2}$/.test(day)
            || !Number.isFinite(Date.parse(`${day}T00:00:00Z`))
            || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day
            || !isValidScheduleSlot(slot)) {
          return json({ error: "valid day (YYYY-MM-DD) and slot (0-3) are required" }, 400);
        }
        const now = new Date().toISOString();
        await env.DB.prepare(
          `INSERT INTO scheduled_slots (day, slot, status, attempts, created_at, updated_at)
           VALUES (?, ?, 'queued', 0, ?, ?)
           ON CONFLICT(day, slot) DO NOTHING`,
        ).bind(day, slot, now, now).run();
        return json({ ok: true, day, slot });
      }

      if (path === "/api/recovery/claim" && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const now = new Date();
        const nowIso = now.toISOString();
        const staleGenerating = new Date(now.getTime() - 75 * 60 * 1000).toISOString();
        const staleDispatching = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
        const staleQueued = new Date(now.getTime() - 15 * 60 * 1000).toISOString();

        // Reconcile schedule slots missed entirely by GitHub's cron delivery.
        // Only create slots that are at least 15 minutes old and no more than
        // 24 hours late; the date+slot primary key makes this idempotent.
        const scheduleTimes = DAILY_SCHEDULE_SLOTS.map((entry) => entry.time);
        const today = manilaDay(now);
        const dueSlots = [];
        for (const offset of [0, 1]) {
          const day = new Date(Date.parse(`${today}T00:00:00Z`) - offset * 86_400_000)
            .toISOString().slice(0, 10);
          for (let slot = 0; slot < scheduleTimes.length; slot += 1) {
            const targetMs = Date.parse(`${day}T${scheduleTimes[slot]}:00+08:00`);
            const ageMs = now.getTime() - targetMs;
            if (ageMs >= 15 * 60 * 1000 && ageMs <= 24 * 60 * 60 * 1000) {
              const targetIso = new Date(targetMs).toISOString();
              dueSlots.push(env.DB.prepare(
                `INSERT INTO scheduled_slots (day, slot, status, attempts, created_at, updated_at)
                 VALUES (?, ?, 'queued', 0, ?, ?) ON CONFLICT(day, slot) DO NOTHING`,
              ).bind(day, slot, targetIso, targetIso));
            }
          }
        }
        if (dueSlots.length) await env.DB.batch(dueSlots);

        const claimed = await env.DB.prepare(
          `UPDATE scheduled_slots
           SET status = 'dispatching', attempts = attempts + 1, updated_at = ?
           WHERE rowid IN (
             SELECT rowid FROM scheduled_slots
             WHERE slot BETWEEN 0 AND 3
               AND attempts < 4 AND (
               status = 'failed'
               OR (status IN ('queued', 'dispatching') AND updated_at <= ?)
               OR (status IN ('generating', 'rendering') AND updated_at <= ?)
             )
             ORDER BY day ASC, slot ASC
             LIMIT 4
           )
           RETURNING day, slot, job_id, attempts`,
        ).bind(nowIso, staleDispatching, staleGenerating).all<{
          day: string; slot: number; job_id: string | null; attempts: number;
        }>();
        return json({ slots: claimed.results ?? [] });
      }

      if (path === "/api/jobs" && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const slot = Number(url.searchParams.get("slot") ?? "0");
        if (!isValidScheduleSlot(slot)) {
          return json({ error: "slot must be 0, 1, 2 or 3" }, 400);
        }
        const scheduledDay = url.searchParams.get("day") ?? undefined;
        return json(await startJob(env, slot, scheduledDay));
      }

      const jobMatch = path.match(/^\/api\/jobs\/([^/]+)$/);
      if (jobMatch && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const row = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs WHERE id = ?",
        )
          .bind(jobMatch[1])
          .first();
        if (!row) return json({ error: "not found" }, 404);
        return json(row);
      }

      const completeMatch = path.match(/^\/api\/jobs\/([^/]+)\/complete$/);
      if (completeMatch && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const body = (await request.json()) as RenderResult;
        if (!body?.variants?.landscape) {
          return json({ error: "variants.landscape is required" }, 400);
        }
        const out = await completeJob(env, completeMatch[1], body);
        return json(out);
      }

      const failMatch = path.match(/^\/api\/jobs\/([^/]+)\/fail$/);
      if (failMatch && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const body = (await request.json().catch(() => ({}))) as { error?: string };
        await failJob(env, failMatch[1], body.error ?? "render failed");
        return json({ ok: true });
      }

      if (path === "/jobs" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs ORDER BY created_at DESC LIMIT 50",
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/videos" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, duration_sec, size_bytes, content_source, review_status, created_at FROM videos ORDER BY created_at DESC LIMIT 50",
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/posts" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const rows = await env.DB.prepare(
          `SELECT p.*, v.title AS video_title, v.subtitle AS video_subtitle, r.payload AS content_payload
           FROM posts p LEFT JOIN videos v ON v.id = p.video_id
           LEFT JOIN render_jobs r ON r.id = p.video_id ORDER BY p.created_at DESC LIMIT 100`,
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/api/accounts" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        return json(await getPublishAccounts(env));
      }

      if (path === "/api/posts" && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const body = (await request.json()) as {
          videoId?: string;
          posts?: Array<{
            platform: string;
            status: string;
            platform_post_id?: string | null;
            post_url?: string | null;
            error?: string | null;
          }>;
        };
        const posts = body.posts;
        if (!body.videoId || !Array.isArray(posts)) {
          return json({ error: "videoId and posts[] are required" }, 400);
        }
        const now = new Date().toISOString();
        for (const post of posts) {
          await env.DB.prepare(
            `INSERT INTO posts (id, video_id, platform, status, platform_post_id, post_url, error, attempts, posted_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
             ON CONFLICT(video_id, platform) DO UPDATE SET
               status = CASE WHEN posts.status = 'posted' THEN 'posted' ELSE excluded.status END,
               platform_post_id = COALESCE(posts.platform_post_id, excluded.platform_post_id),
               post_url = COALESCE(posts.post_url, excluded.post_url),
               error = CASE WHEN posts.status = 'posted' THEN NULL ELSE excluded.error END,
               attempts = posts.attempts + CASE WHEN posts.status = 'posted' THEN 0 ELSE 1 END,
               posted_at = COALESCE(posts.posted_at, excluded.posted_at)`,
          )
            .bind(
              crypto.randomUUID(),
              body.videoId,
              post.platform,
              post.status,
              post.platform_post_id ?? null,
              post.post_url ?? null,
              post.error ?? null,
              post.status === "posted" ? now : null,
              now,
            )
            .run();
        }
        const requiredPlatforms = ["facebook", "youtube"];
        const confirmed = new Set(posts
          .filter((post) => post.status === "posted" || post.status === "already_posted")
          .map((post) => post.platform));
        const missingOrFailed = requiredPlatforms.filter((platform) => !confirmed.has(platform));
        const video = await env.DB.prepare("SELECT day, slot FROM videos WHERE id = ?")
          .bind(body.videoId)
          .first<{ day: string; slot: number }>();
        if (video) {
          const slotStatus = missingOrFailed.length === 0 ? "published" : "failed";
          const failure = missingOrFailed.length
            ? missingOrFailed.map((platform) => {
                const result = posts.find((post) => post.platform === platform);
                return `${platform}: ${result?.error ?? result?.status ?? "no publication confirmation"}`;
              }).join("; ").slice(0, 2000)
            : null;
          await env.DB.prepare(
            "UPDATE scheduled_slots SET status = ?, last_error = ?, updated_at = ? WHERE day = ? AND slot = ?",
          ).bind(slotStatus, failure, now, video.day, video.slot).run();
        }
        return json({
          ok: true,
          recorded: posts.length,
          scheduleStatus: missingOrFailed.length === 0 ? "published" : "failed",
          missingOrFailed,
        });
      }

      if (path === "/oauth/debug" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const platformId = url.searchParams.get("platform") ?? "facebook";
        const platform = findPlatform(platformId);
        if (!platform) return json({ error: "unknown platform" }, 404);
        const raw = (env as unknown as Record<string, unknown>)[platform.clientIdEnv];
        return json({
          platform: platform.id,
          clientIdEnv: platform.clientIdEnv,
          clientIdPresent: typeof raw === "string" && raw.trim().length > 0,
          clientIdLength: typeof raw === "string" ? raw.trim().length : 0,
          publicBaseUrl: env.PUBLIC_BASE_URL,
          redirectUri: `${env.PUBLIC_BASE_URL.replace(/\/+$/, "")}/oauth/callback/${platform.id}`,
          authorizeUrl: platform.authorizeUrl,
          scopes: platform.scopes,
        });
      }

      if (path === "/review" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        return renderReviewPage(env, url);
      }

      const reviewAction = path.match(/^\/review\/([^/]+)\/(approve|reject)$/);
      if (reviewAction && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const id = reviewAction[1];
        const status = reviewAction[2] === "approve" ? "approved" : "rejected";
        const note = url.searchParams.get("note");
        await env.DB.prepare(
          "UPDATE videos SET review_status = ?, review_note = ?, reviewed_at = ? WHERE id = ?",
        )
          .bind(status, note, new Date().toISOString(), id)
          .run();
        const back = new URL("/review", url.origin);
        const t = tokenFrom(request, url);
        if (t) back.searchParams.set("token", t);
        return Response.redirect(back.toString(), 303);
      }

      if (path === "/connect" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        return renderConnectPage(env);
      }

      const oauthStart = path.match(/^\/oauth\/start\/([a-z]+)$/);
      if (oauthStart && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        return beginOAuth(env, oauthStart[1], url);
      }

      const oauthCallback = path.match(/^\/oauth\/callback\/([a-z]+)$/);
      if (oauthCallback && method === "GET") {
        return finishOAuth(env, oauthCallback[1], url);
      }

      return json({ error: "not found", path }, 404);
    } catch (err) {
      return json({ error: (err as Error).message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
