import type { Env, RenderResult } from "./types";
import { startJob, completeJob, failJob, manilaDay } from "./jobs";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function tokenFrom(request: Request): string | null {
  const header = request.headers.get("x-api-token");
  if (header) return header.trim();
  const auth = request.headers.get("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  return null;
}

async function safeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(left);
  const y = new Uint8Array(right);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function authorized(request: Request, env: Env): Promise<boolean> {
  if (!env.VIDEO_API_TOKEN) return false;
  const provided = tokenFrom(request);
  return provided !== null && await safeEqual(provided, env.VIDEO_API_TOKEN);
}

function unauthorized(): Response {
  return json({ error: "unauthorized", hint: "pass the x-api-token header or a Bearer token" }, 401);
}

async function readLimitedText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

/** Video-only API. No publishing, social-account, OAuth, or review endpoints. */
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
          delivery: "github-release-assets",
          endpoints: ["/health", "/api/jobs", "/api/jobs/:id", "/api/jobs/:id/complete", "/api/jobs/:id/fail", "/jobs", "/videos"],
        });
      }
      if (path === "/health" && method === "GET") {
        return json({ ok: true, service: "video-only", day: manilaDay() });
      }
      if (path === "/api/jobs" && method === "POST") {
        if (!(await authorized(request, env))) return unauthorized();
        const slot = Number(url.searchParams.get("slot") ?? "0");
        if (!Number.isInteger(slot) || slot < 0 || slot > 2) return json({ error: "slot must be 0, 1 or 2" }, 400);
        return json(await startJob(env, slot));
      }

      const jobMatch = path.match(/^\\/api\\/jobs\\/([^/]+)$/);
      if (jobMatch && method === "GET") {
        if (!(await authorized(request, env))) return unauthorized();
        const row = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs WHERE id = ?",
        ).bind(jobMatch[1]).first();
        if (!row) return json({ error: "not found" }, 404);
        return json(row);
      }

      const completeMatch = path.match(/^\\/api\\/jobs\\/([^/]+)\\/complete$/);
      if (completeMatch && method === "POST") {
        if (!(await authorized(request, env))) return unauthorized();
        const rawBody = await readLimitedText(request, 64 * 1024);
        if (rawBody === null) return json({ error: "request body too large" }, 413);
        let body: RenderResult;
        try {
          body = JSON.parse(rawBody) as RenderResult;
        } catch {
          return json({ error: "invalid JSON body" }, 400);
        }
        if (!body || typeof body !== "object" || !body.variants?.landscape || !body.variants?.vertical) {
          return json({ error: "landscape and vertical artifact references are required" }, 400);
        }
        return json(await completeJob(env, completeMatch[1], body));
      }

      const failMatch = path.match(/^\\/api\\/jobs\\/([^/]+)\\/fail$/);
      if (failMatch && method === "POST") {
        if (!(await authorized(request, env))) return unauthorized();
        const rawBody = await readLimitedText(request, 8 * 1024);
        if (rawBody === null) return json({ error: "request body too large" }, 413);
        let body: { error?: unknown };
        try {
          body = rawBody ? JSON.parse(rawBody) as { error?: unknown } : {};
        } catch {
          return json({ error: "invalid JSON body" }, 400);
        }
        const error = typeof body?.error === "string" ? body.error.slice(0, 2000) : "render failed";
        await failJob(env, failMatch[1], error);
        return json({ ok: true });
      }

      if (path === "/jobs" && method === "GET") {
        if (!(await authorized(request, env))) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, status, error, created_at, updated_at FROM render_jobs ORDER BY created_at DESC LIMIT 50",
        ).all();
        return json(rows.results ?? []);
      }

      if (path === "/videos" && method === "GET") {
        if (!(await authorized(request, env))) return unauthorized();
        const rows = await env.DB.prepare(
          "SELECT id, day, slot, angle, title, variants, duration_sec, size_bytes, content_source, review_status, created_at FROM videos ORDER BY created_at DESC LIMIT 50",
        ).all<Record<string, unknown>>();
        const videos = (rows.results ?? []).map((row) => {
          let variants: Record<string, unknown> = {};
          try {
            const parsed: unknown = JSON.parse(String(row.variants ?? "{}"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              variants = parsed as Record<string, unknown>;
            }
          } catch {
            variants = {};
          }
          return { ...row, variants, artifactRunUrl: variants.artifactRunUrl ?? null };
        });
        return json(videos);
      }
      return json({ error: "not found", path }, 404);
    } catch (err) {
      console.error("Video API request failed", err);
      return json({ error: "internal server error" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;
