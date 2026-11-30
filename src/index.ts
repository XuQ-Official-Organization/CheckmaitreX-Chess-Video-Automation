import type { Env, RenderResult } from "./types";
import { startJob, completeJob, failJob, manilaDay } from "./jobs";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function tokenFrom(request: Request): string | null {
  const header = request.headers.get("x-api-token");
  if (header) return header.trim();
  const auth = request.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorized(request: Request, env: Env): boolean {
  if (!env.REVIEW_TOKEN) return false;
  const provided = tokenFrom(request);
  return provided !== null && safeEqual(provided, env.REVIEW_TOKEN);
}

function unauthorized(): Response {
  return json({ error: "unauthorized", hint: "pass the x-api-token header or a Bearer token" }, 401);
}

/**
 * Video-only Worker API.
 * No publishing, social-account, OAuth, review, or external-post endpoints.
 * MP4 files are rendered and delivered by GitHub Actions artifacts.
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.length > 1 ? url.pathname.replace(/\\/+$/, "") : "/";
    const method = request.method.toUpperCase();

    try {
      if (path === "/" && method === "GET") {
        return json({
          service: "checkmaitrex-video-only",
          brand: env.BRAND_NAME,
          day: manilaDay(),
          delivery: "github-actions-artifact",
          endpoints: ["/health", "/api/jobs", "/api/jobs/:id", "/api/jobs/:id/complete", "/api/jobs/:id/fail", "/jobs", "/videos"],
        });
      }

      if (path === "/health" && method === "GET") {
        return json({ ok: true, service: "video-only", day: manilaDay() });
      }

      if (path === "/api/jobs" && method === "POST") {
        if (!authorized(request, env)) return unauthorized();
        const slot = Number(url.searchParams.get("slot") ?? "0");
        if (!Number.isInteger(slot) || slot < 0 || slot > 3) {
          return json({ error: "slot must be 0, 1, 2 or 3" }, 400);
        }
        return json(await startJob(env, slot));
      }

      const jobMatch = path.match(/^\\/api\\/jobs\\/([^/]+)$/);
      if (jobMatch && method === "GET") {
        if (!authorized(request, env)) return unauthorized();
        const row = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs WHERE id = ?",
        ).bind(jobMatch[1]).first();
        if (!row) return json({ error: "not found" }, 404);
        return json(row);
      }

      const completeMatch = path.match(/^\\/api\\/jobs\\/([^/]+)\\/complete$/);
      if (completeMatch && method === "POST") {
        if (!authorized(request, env)) return unauthorized();
        const body = (await request.json()) as RenderResult;
        if (!body?.variants?.landscape || !body?.variants?.vertical) {
          return json({ error: "landscape and vertical artifact references are required" }, 400);
        }
        return json(await completeJob(env, completeMatch[1], body));
      }

      const failMatch = path.match(/^\\/api\\/jobs\\/([^/]+)\\/fail$/);
      if (failMatch && method === "POST") {
        if (!authorized(request, env)) return unauthorized();
        const body = (await request.json().catch(() => ({}))) as { error?: string };
        await failJob(env, failMatch[1], body.error ?? "render failed");
        return json({ ok: true });
      }

      if (path === "/jobs" && method === "GET") {
        if (!authorized(request, env)) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs ORDER BY created_at DESC LIMIT 50",
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/videos" && method === "GET") {
        if (!authorized(request, env)) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, duration_sec, size_bytes, content_source, review_status, created_at FROM videos ORDER BY created_at DESC LIMIT 50",
        ).all();
        return json(rows.results ?? []);
      }

      return json({ error: "not found", path }, 404);
    } catch (err) {
      return json({ error: (err as Error).message }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
