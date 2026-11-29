import type { Env } from "./types";
import { PLATFORMS } from "./platforms";

interface AccountRow {
  platform: string;
  account_name: string | null;
  connected_at: string;
  refresh_token: string | null;
  token_status: string | null;
  last_refreshed_at: string | null;
  last_error: string | null;
}

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#0b0d10;color:#e6e8eb;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
header{padding:14px 16px;border-bottom:1px solid #1e2329}
h1{margin:0 0 6px;font-size:17px}
p.sub{margin:0;color:#8b98a5;font-size:13px}
main{padding:16px;display:grid;gap:12px}
article{border:1px solid #1e2329;border-radius:12px;padding:14px;background:#11151a}
h2{margin:0 0 4px;font-size:15px}
.meta{font-size:12px;color:#8b98a5;margin:6px 0}
.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600}
.on{background:#0f2e1d;color:#5ddb92}
.off{background:#2a2f36;color:#9fb3c8}
a.btn{display:block;margin-top:10px;padding:11px;border-radius:8px;background:#f6821f;color:#0b0d10;text-align:center;text-decoration:none;font-weight:600;font-size:14px}
a.btn.ghost{background:#161b22;color:#9fb3c8}
.warn{background:#3b2f00;color:#ffd166;padding:12px;border-radius:8px;margin:16px;font-size:14px}
`;

function esc(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );
}

export async function renderConnectPage(
  env: Env,
  url: URL,
  token: string | null,
): Promise<Response> {
  const rows = await env.DB.prepare(
    `SELECT platform, account_name, connected_at, refresh_token, token_status,
            last_refreshed_at, last_error
     FROM social_accounts`,
  ).all<AccountRow>();

  const connected = new Map<string, AccountRow>();
  for (const row of rows.results ?? []) connected.set(row.platform, row);

  const query = token ? `?token=${encodeURIComponent(token)}` : "";

  const cards = PLATFORMS.map((platform) => {
    const account = connected.get(platform.id);
    const tokenStatus = account?.token_status ?? "connected";
    const needsReconnect = tokenStatus === "reauthorization_required";
    const hasRefreshToken = Boolean(account?.refresh_token);
    const status = account
      ? needsReconnect
        ? `<span class="badge off">reauthorization required</span>`
        : tokenStatus === "refresh_error"
          ? `<span class="badge off">refresh issue</span>`
          : tokenStatus === "check_required"
            ? `<span class="badge off">connection check required</span>`
            : `<span class="badge on">connected</span>`
      : `<span class="badge off">not connected</span>`;

    const lifecycle = platform.id === "facebook"
      ? "Facebook validates the Page token when publishing; Meta may still revoke it."
      : hasRefreshToken
        ? "Access token renews automatically while the provider refresh token remains valid."
        : "No refresh token is stored; reconnect may be required when this token expires.";
    const detail = account
      ? `<div class="meta">${esc(account.account_name ?? platform.id)} · since ${esc(account.connected_at.slice(0, 10))}</div>
         <div class="meta">${esc(lifecycle)}</div>
         ${account.last_refreshed_at ? `<div class="meta">Last token refresh: ${esc(account.last_refreshed_at.slice(0, 10))}</div>` : ""}
         ${account.last_error ? `<div class="meta">${esc(account.last_error)}</div>` : ""}`
      : `<div class="meta">${esc(platform.notes)}</div>`;

    const action = account
      ? `<a class="btn ghost" href="/oauth/start/${esc(platform.id)}${esc(query)}">Reconnect</a>`
      : `<a class="btn" href="/oauth/start/${esc(platform.id)}${esc(query)}">Connect</a>`;

    return `<article>
  <h2>${esc(platform.label)} ${status}</h2>
  <div class="meta">sends the <strong>${esc(platform.variant)}</strong> variant</div>
  ${detail}
  ${action}
</article>`;
  }).join("");

  const banner = env.REVIEW_TOKEN
    ? ""
    : `<div class="warn"><strong>Walang REVIEW_TOKEN.</strong> Hindi ito secure. Mag-set ng secret bago mag-connect.</div>`;

  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect platforms — ${esc(env.BRAND_NAME)}</title>
<style>${STYLE}</style>
</head><body>
<header>
  <h1>Connect platforms</h1>
  <p class="sub">Tokens are encrypted with AES-GCM before they are stored.</p>
</header>
${banner}
<main>${cards}</main>
</body></html>`;

  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
