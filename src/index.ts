import type { Env, RenderResult } from "./types";
import { startJob, completeJob, failJob, manilaDay } from "./jobs";
import { renderReviewPage } from "./review";
import { renderConnectPage } from "./connect";
import { beginOAuth, finishOAuth } from "./oauth";
import { decryptToken } from "./crypto";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function tokenFrom(request: Request, url: URL): string | null {
  const header = request.headers.get("x-api-token");
  if (header && header.trim() !== "") return header.trim();

  const auth = request.headers.get("authorization");
  if (auth && auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();

  const query = url.searchParams.get("token");
  return query && query.trim() !== "" ? query.trim() : null;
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
    { error: "unauthorized", hint: "pass ?token=<REVIEW_TOKEN> or the x-api-token header" },
    401,
  );
}

serveMedia functionexport default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/";
    const method = request.method.toUpperCase();

    try {
      if (path === "/" && method === "GET") {
        return json({
          service: "chess-video-automation",
          brand: env.BRAND_NAME,
          day: manilaDay(),
          endpoints: [
            "/health",
            "POST /api/jobs?slot=0|1|2",
            "GET /api/jobs/:id",
            "POST /api/jobs/:id/complete",
            "POST /api/jobs/:id/fail",
            "GET /jobs",
            "GET /videos",
            "GET /posts",
            "GET /media/<key>",
            "GET /review",
            "GET /connect",
            "GET /oauth/start/:platform",
            "GET /oauth/callback/:platform",
            "POST /api/post/:videoId",
          ],
        });
      }

      if (path === "/health") return json({ ok: true, day: manilaDay() });

      if (path === "/api/jobs" && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();
        const slot = Number(url.searchParams.get("slot") ?? "0");
        if (!Number.isInteger(slot) || slot < 0 || slot > 2) {
          return json({ error: "slot must be 0, 1 or 2" }, 400);
        }
        return json(await startJob(env, slot));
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
        if (!body?.variants?.landscape) return json({ error: "variants.landscape is required" }, 400);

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
          "SELECT id, day, slot, angle, title, r2_key, variants, duration_sec, size_bytes, content_source, review_status, created_at FROM videos ORDER BY created_at DESC LIMIT 50",
        ).all<Record<string, unknown>>();
        return json(
          (rows.results ?? []).map((row) => ({
            ...row,
            url: `${env.PUBLIC_BASE_URL}/media/${String(row.r2_key)}`,
          })),
        );
      }

      if (path === "/posts" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT * FROM posts ORDER BY created_at DESC LIMIT 100",
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/api/accounts" && method === "GET") {
        if (!authorized(request, env, url)) return unauthorized();
        const rows = await env.DB.prepare("SELECT * FROM social_accounts").all<{
          platform: string;
          external_id: string | null;
          access_token: string;
          extra: string | null;
        }>();
        const passphrase = env.TOKEN_ENCRYPTION_KEY ?? "";
        const out: Record<string, unknown> = {};
        for (const row of rows.results ?? []) {
          out[row.platform] = {
            access_token: await decryptToken(passphrase, row.access_token),
            external_id: row.external_id,
            extra: row.extra ? JSON.parse(row.extra) : {},
          };
        }
        return json(out);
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
        if (!body.videoId || !Array.isArray(body.posts)) {
          return json({ error: "videoId and posts[] are required" }, 400);
        }
        const now = new Date().toISOString();
        for (const post of body.posts) {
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
        return json({ ok: true, recorded: body.posts.length });
      }

      if (path === "/review" && method === "GET") {
        return renderReviewPage(env, url, tokenFrom(request, url));
      }

      const reviewAction = path.match(/^\/review\/([^/]+)\/(approve|reject)$/);
      if (reviewAction && method === "POST") {
        if (!authorized(request, env, url)) return unauthorized();

        const videoId = reviewAction[1];
        const status = reviewAction[2] === "approve" ? "approved" : "rejected";
        const note = url.searchParams.get("note");

        await env.DB.prepare(
          "UPDATE videos SET review_status = ?, review_note = ?, reviewed_at = ? WHERE id = ?",
        )
          .bind(status, note, new Date().toISOString(), videoId)
          .run();

        const back = new URL("/review", url.origin);
        const token = tokenFrom(request, url);
        if (token) back.searchParams.set("token", token);
        return Response.redirect(back.toString(), 303);
      }

      if (path === "/connect" && method === "GET") {
        return renderConnectPage(env, url, tokenFrom(request, url));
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
