import type { Env } from "./types";

interface VideoRow {
  id: string;
  day: string;
  slot: number;
  angle: string;
  title: string;
  subtitle: string;
  duration_sec: number | null;
  size_bytes: number | null;
  content_source: string | null;
  review_status: string;
  created_at: string;
}

interface PostRow {
  video_id: string;
  platform: string;
  status: string;
  post_url: string | null;
  error: string | null;
}

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0b0d10;color:#e6e8eb;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
header{padding:16px;border-bottom:1px solid #1e2329}
h1{margin:0 0 6px;font-size:18px}
p.sub{margin:0;color:#8b98a5;font-size:13px}
main{padding:16px;display:grid;gap:14px}
article{border:1px solid #1e2329;border-radius:12px;padding:14px;background:#11151a}
h2{margin:0 0 4px;font-size:15px}
.meta{font-size:12px;color:#8b98a5;margin:6px 0 10px}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
.pending{background:#3b2f00;color:#ffd166}
.approved{background:#0f2e1d;color:#5ddb92}
.rejected{background:#3a1414;color:#ff8f8f}
.posted{background:#0f2e1d;color:#5ddb92}
.failed{background:#3a1414;color:#ff8f8f}
.skipped,.not_connected{background:#1e2329;color:#8b98a5}
ul.posts{list-style:none;padding:0;margin:8px 0 0;font-size:13px}
ul.posts li{padding:4px 0;border-top:1px solid #1e2329}
ul.posts a{color:#f6821f;text-decoration:none}
.warn{background:#3b2f00;color:#ffd166;padding:12px;border-radius:8px;margin:16px}
.empty{color:#8b98a5;padding:24px;text-align:center}
`;

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string,
  );
}

export async function renderReviewPage(
  env: Env,
  url: URL,
  token: string | null,
): Promise<Response> {
  const requested = url.searchParams.get("status") ?? "all";
  const filter = ["all", "pending", "approved", "rejected"].includes(requested)
    ? requested
    : "all";

  const sql =
    filter === "all"
      ? "SELECT * FROM videos ORDER BY created_at DESC LIMIT 100"
      : "SELECT * FROM videos WHERE review_status = ? ORDER BY created_at DESC LIMIT 100";

  const statement =
    filter === "all" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(filter);
  const videos = (await statement.all<VideoRow>()).results ?? [];

  const posts = (await env.DB.prepare("SELECT * FROM posts ORDER BY created_at DESC LIMIT 400").all<PostRow>())
    .results ?? [];

  const byVideo = new Map<string, PostRow[]>();
  for (const post of posts) {
    const list = byVideo.get(post.video_id) ?? [];
    list.push(post);
    byVideo.set(post.video_id, list);
  }

  const query = token ? `?token=${encodeURIComponent(token)}` : "";
  const warning = env.REVIEW_TOKEN
    ? ""
    : `<div class="warn">REVIEW_TOKEN is not set. Anyone with this URL can see this page.</div>`;

  const cards = videos
    .map((video) => {
      const list = byVideo.get(video.id) ?? [];
      const items = list.length
        ? `<ul class="posts">${list
            .map(
              (post) =>
                `<li><span class="badge ${esc(post.status)}">${esc(post.status)}</span> ${esc(
                  post.platform,
                )}${
                  post.post_url
                    ? ` — <a href="${esc(post.post_url)}" target="_blank" rel="noopener">open post</a>`
                    : ""
                }${post.error ? ` — <span style="color:#ff8f8f">${esc(post.error)}</span>` : ""}</li>`,
            )
            .join("")}</ul>`
        : `<div class="meta">No posts recorded yet.</div>`;

      return `<article>
  <h2>${esc(video.title)}</h2>
  <div class="meta">${esc(video.subtitle)}</div>
  <div class="meta">
    <span class="badge ${esc(video.review_status)}">${esc(video.review_status)}</span>
    &nbsp; day ${esc(video.day)} · slot ${esc(video.slot)} · ${esc(video.angle)}
    · ${esc(video.content_source ?? "llm")}
    · ${video.duration_sec ? `${Math.round(Number(video.duration_sec))}s` : "—"}
  </div>
  ${items}
</article>`;
    })
    .join("");

  const body = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Publish log</title>
<style>${STYLE}</style>
</head>
<body>
<header>
  <h1>Publish log</h1>
  <p class="sub">Videos are posted straight from the runner. Nothing is stored.</p>
</header>
${warning}
<main>${cards || `<div class="empty">No videos yet.</div>`}</main>
</body>
</html>`;

  return new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
