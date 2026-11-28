import type { Env } from "./types";

interface VideoRow {
  id: string;
  day: string;
  slot: number;
  angle: string;
  title: string;
  subtitle: string;
  r2_key: string;
  variants: string;
  duration_sec: number;
  size_bytes: number;
  content_source: string;
  review_status: string;
  review_note: string | null;
  created_at: string;
}

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0b0d10;color:#e6e8eb;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
header{padding:14px 16px;border-bottom:1px solid #1e2329;position:sticky;top:0;background:#0b0d10;z-index:2}
h1{margin:0 0 10px;font-size:17px}
nav a{display:inline-block;margin:0 6px 6px 0;padding:6px 12px;border-radius:999px;background:#161b22;color:#9fb3c8;text-decoration:none;font-size:13px}
nav a.on{background:#f6821f;color:#0b0d10;font-weight:600}
main{padding:16px;display:grid;gap:16px}
article{border:1px solid #1e2329;border-radius:12px;padding:12px;background:#11151a}
video{width:100%;border-radius:8px;background:#000;display:block}
h2{margin:10px 0 4px;font-size:15px;line-height:1.3}
.meta{font-size:12px;color:#8b98a5;margin:6px 0}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
.pending{background:#3b2f00;color:#ffd166}
.approved{background:#0f2e1d;color:#5ddb92}
.rejected{background:#3a1414;color:#ff8f8f}
.row{display:flex;gap:8px;margin-top:10px}
button{flex:1;padding:11px;border-radius:8px;border:0;font-weight:600;font-size:14px}
.ok{background:#1f9d55;color:#fff}
.no{background:#3a1414;color:#ff8f8f;border:1px solid #5a2020}
.warn{background:#3b2f00;color:#ffd166;padding:12px;border-radius:8px;margin:16px;font-size:14px}
.empty{color:#8b98a5;padding:32px;text-align:center}
`;

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

function formatBytes(bytes: number): string {
  if (!bytes) return "0 MB";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export async function renderReviewPage(
  env: Env,
  url: URL,
  token: string | null,
): Promise<Response> {
  const requested = url.searchParams.get("status") ?? "all";
  const filter = ["all", "pending", "approved", "rejected"].includes(requested) ? requested : "all";

  const statement =
    filter === "all"
      ? env.DB.prepare("SELECT * FROM videos ORDER BY created_at DESC LIMIT 100")
      : env.DB.prepare(
          "SELECT * FROM videos WHERE review_status = ? ORDER BY created_at DESC LIMIT 100",
        ).bind(filter);

  const rows = (await statement.all<VideoRow>()).results ?? [];
  const query = token ? `?token=${encodeURIComponent(token)}` : "";

  const cards = rows.length
    ? rows
        .map((row) => {
          const mediaUrl = `${env.PUBLIC_BASE_URL}/media/${row.r2_key}`;
          const variants = (() => {
            try {
              return Object.keys(JSON.parse(row.variants) as Record<string, unknown>).join(", ");
            } catch {
              return "landscape";
            }
          })();

          return `
<article>
  <video src="${esc(mediaUrl)}" controls preload="metadata" playsinline></video>
  <h2>${esc(row.title)}</h2>
  <div class="meta">${esc(row.subtitle)}</div>
  <div class="meta">
    <span class="badge ${esc(row.review_status)}">${esc(row.review_status)}</span>
    &nbsp;${esc(row.day)} · slot ${esc(row.slot)} · ${esc(row.angle)}
    <br>${Math.round(row.duration_sec)}s · ${formatBytes(row.size_bytes)} · ${esc(row.content_source)} · ${esc(variants)}
  </div>
  <div class="row">
    <form method="POST" action="/review/${esc(row.id)}/approve${esc(query)}" style="flex:1">
      <button class="ok" type="submit">Approve</button>
    </form>
    <form method="POST" action="/review/${esc(row.id)}/reject${esc(query)}" style="flex:1">
      <button class="no" type="submit">Reject</button>
    </form>
  </div>
</article>`;
        })
        .join("")
    : `<div class="empty">Wala pang video. Patakbuhin ang render workflow muna.</div>`;

  const banner = env.REVIEW_TOKEN
    ? ""
    : `<div class="warn"><strong>Walang REVIEW_TOKEN.</strong> Kahit sino na may link ay makaka-approve at makakanood. Mag-set ng secret bago gamitin ito.</div>`;

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Review — ${esc(env.BRAND_NAME)}</title>
<style>${STYLE}</style>
</head><body>
<header>
  <h1>Review queue</h1>
  <nav>
    <a class="${filter === "all" ? "on" : ""}" href="/review${esc(query)}">All</a>
    <a class="${filter === "pending" ? "on" : ""}" href="/review?status=pending${token ? `&token=${encodeURIComponent(token)}` : ""}">Pending</a>
    <a class="${filter === "approved" ? "on" : ""}" href="/review?status=approved${token ? `&token=${encodeURIComponent(token)}` : ""}">Approved</a>
    <a class="${filter === "rejected" ? "on" : ""}" href="/review?status=rejected${token ? `&token=${encodeURIComponent(token)}` : ""}">Rejected</a>
  </nav>
</header>
${banner}
<main>${cards}</main>
</body></html>`;

  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
