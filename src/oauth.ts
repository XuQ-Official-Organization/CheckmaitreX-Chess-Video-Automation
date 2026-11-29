import type { Env } from "./types";
import { findPlatform, formatOAuthScopes, type PlatformMeta } from "./platforms";
import { encryptToken } from "./crypto";

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

function envValue(env: Env, name: string): string | undefined {
  const value = (env as unknown as Record<string, unknown>)[name];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

function redirectUri(env: Env, platform: PlatformMeta): string {
  return `${env.PUBLIC_BASE_URL.replace(/\/+$/, "")}/oauth/callback/${platform.id}`;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string),
  );
}

function page(title: string, body: string): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
<style>body{margin:0;background:#0b0d10;color:#e6e8eb;font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px}
h1{font-size:19px}a{color:#f6821f}code{background:#161b22;padding:2px 6px;border-radius:4px;font-size:13px}
.box{border:1px solid #1e2329;border-radius:12px;padding:16px;background:#11151a;margin-top:16px}</style>
</head><body><h1>${escapeHtml(title)}</h1><div class="box">${body}</div></body></html>`,
    { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

interface Identity {
  name: string | null;
  id: string | null;
  extra: Record<string, unknown>;
  /** Facebook hands back a Page token, which is what actually posts. */
  accessTokenOverride?: string;
}

// ---------------------------------------------------------------------------
// Step 1 — send the user to the platform
// ---------------------------------------------------------------------------

export async function beginOAuth(env: Env, platformId: string, _url: URL): Promise<Response> {
  const platform = findPlatform(platformId);
  if (!platform) {
    return page("Unknown platform", `<p>No platform named <code>${escapeHtml(platformId)}</code>.</p>`);
  }

  const clientId = envValue(env, platform.clientIdEnv);
  const clientSecret = envValue(env, platform.clientSecretEnv);
  if (!clientId || !clientSecret) {
    const missing = [
      !clientId ? platform.clientIdEnv : null,
      !clientSecret ? platform.clientSecretEnv : null,
    ].filter((value): value is string => value !== null);
    return page(
      `${platform.label} is not configured`,
      `<p>Before connecting, add these Worker secrets: ${missing.map((name) => `<code>${escapeHtml(name)}</code>`).join(", ")}.</p>`,
    );
  }

  const state = randomToken(16);
  const verifier = platform.pkce ? randomToken(48) : null;

  await env.DB.prepare(
    "INSERT INTO oauth_states (state, platform, code_verifier, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(state, platform.id, verifier, new Date().toISOString())
    .run();

  const authorize = new URL(platform.authorizeUrl);
  const params = authorize.searchParams;

  if (platform.id === "tiktok") params.set("client_key", clientId);
  else params.set("client_id", clientId);

  params.set("redirect_uri", redirectUri(env, platform));
  params.set("response_type", "code");
  params.set("state", state);
  if (platform.id === "facebook" || platform.id === "instagram") {
    if (!platform.configId) {
      return page("Facebook Login is not configured", "<p>Set the Facebook Login for Business configuration ID in the platform settings.</p>");
    }
    params.set("config_id", platform.configId);
    params.set("override_default_response_type", "true");
  } else {
    params.set("scope", formatOAuthScopes(platform));
  }

  for (const [key, value] of Object.entries(platform.extraAuthParams ?? {})) {
    params.set(key, value);
  }

  if (verifier) {
    params.set("code_challenge", await pkceChallenge(verifier));
    params.set("code_challenge_method", "S256");
  }

  return Response.redirect(authorize.toString(), 302);
}

// ---------------------------------------------------------------------------
// Step 2 — the platform sends the user back here
// ---------------------------------------------------------------------------

export async function finishOAuth(env: Env, platformId: string, url: URL): Promise<Response> {
  const platform = findPlatform(platformId);
  if (!platform) {
    return page("Unknown platform", `<p>No platform named <code>${escapeHtml(platformId)}</code>.</p>`);
  }

  const error = url.searchParams.get("error");
  if (error) {
    const description = url.searchParams.get("error_description") ?? "";
    return page("Authorization cancelled", `<p>${escapeHtml(error)}: ${escapeHtml(description)}</p>`);
  }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) {
    return page("Missing parameters", "<p>The callback had no code or state.</p>");
  }

  const stored = await env.DB.prepare(
    "SELECT platform, code_verifier, created_at FROM oauth_states WHERE state = ?",
  )
    .bind(state)
    .first<{ platform: string; code_verifier: string | null; created_at: string }>();

  if (!stored || stored.platform !== platform.id) {
    return page(
      "Invalid state",
      "<p>This authorization link is invalid. Start again from the connect page.</p>",
    );
  }

  const stateAgeMs = Date.now() - Date.parse(stored.created_at);
  if (!Number.isFinite(stateAgeMs) || stateAgeMs < 0 || stateAgeMs > 10 * 60 * 1000) {
    await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();
    return page("Authorization expired", "<p>The connection request expired. Start again from the connect page.</p>");
  }

  await env.DB.prepare("DELETE FROM oauth_states WHERE state = ?").bind(state).run();

  const clientId = envValue(env, platform.clientIdEnv);
  const clientSecret = envValue(env, platform.clientSecretEnv);
  if (!clientId || !clientSecret) {
    return page(
      "Not configured",
      `<p>Set <code>${platform.clientIdEnv}</code> and <code>${platform.clientSecretEnv}</code>.</p>`,
    );
  }

  let token: TokenResponse;
  try {
    token = await exchangeCode(
      platform,
      clientId,
      clientSecret,
      code,
      redirectUri(env, platform),
      stored.code_verifier,
    );
  } catch (err) {
    return page("Token exchange failed", `<p>${escapeHtml((err as Error).message)}</p>`);
  }

  let identity: Identity;
  try {
    identity = await lookupIdentity(platform, token.access_token);
  } catch (err) {
    return page(
      "Account verification failed",
      `<p>${escapeHtml((err as Error).message)}</p><p>No account was saved. Return to the connect page and try again.</p>`,
    );
  }

  if (!identity.id || !identity.name) {
    return page(
      "Account verification failed",
      "<p>The platform did not return a usable account identity. No account was saved.</p>",
    );
  }

  const passphrase = env.TOKEN_ENCRYPTION_KEY;
  if (!passphrase) {
    return page("Not configured", "<p>Set the secret <code>TOKEN_ENCRYPTION_KEY</code> first.</p>");
  }

  const usableToken = identity.accessTokenOverride ?? token.access_token;

  const accessToken = await encryptToken(passphrase, usableToken);
  const refreshToken = token.refresh_token
    ? await encryptToken(passphrase, token.refresh_token)
    : null;
  const expiresAt = platform.id !== "facebook" && platform.id !== "instagram" && token.expires_in
    ? new Date(Date.now() + token.expires_in * 1000).toISOString()
    : null;

  await env.DB.prepare(
    `INSERT INTO social_accounts (platform, account_name, external_id, access_token, refresh_token, expires_at, scopes, extra, connected_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(platform) DO UPDATE SET
       account_name = excluded.account_name,
       external_id = excluded.external_id,
       access_token = excluded.access_token,
       refresh_token = excluded.refresh_token,
       expires_at = excluded.expires_at,
       scopes = excluded.scopes,
       extra = excluded.extra,
       connected_at = excluded.connected_at`,
  )
    .bind(
      platform.id,
      identity.name,
      identity.id,
      accessToken,
      refreshToken,
      expiresAt,
      platform.scopes.join(" "),
      JSON.stringify(identity.extra),
      new Date().toISOString(),
    )
    .run();

  return page(
    `${platform.label} connected`,
    `<p>Account: <strong>${escapeHtml(identity.name ?? "unknown")}</strong></p>
     <p>Return to the Connect platforms page in your browser history to connect another account.</p>`,
  );
}

// ---------------------------------------------------------------------------
// Code -> token
// ---------------------------------------------------------------------------

async function exchangeCode(
  platform: PlatformMeta,
  clientId: string,
  clientSecret: string,
  code: string,
  redirect: string,
  verifier: string | null,
): Promise<TokenResponse> {
  const form = new URLSearchParams();
  if (platform.id !== "facebook" && platform.id !== "instagram") form.set("grant_type", "authorization_code");
  form.set("code", code);
  form.set("redirect_uri", redirect);

  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  };

  if (platform.id === "tiktok") {
    form.set("client_key", clientId);
    form.set("client_secret", clientSecret);
  } else if (platform.id === "x") {
    headers.authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
    form.set("client_id", clientId);
    if (verifier) form.set("code_verifier", verifier);
  } else {
    form.set("client_id", clientId);
    form.set("client_secret", clientSecret);
  }

  let response: Response;
  if (platform.id === "facebook" || platform.id === "instagram") {
    // Meta authorization-code exchange for Facebook Login for Business uses GET.
    const endpoint = new URL(platform.tokenUrl);
    for (const [key, value] of form.entries()) endpoint.searchParams.set(key, value);
    response = await fetch(endpoint.toString(), { method: "GET", headers: { accept: "application/json" } });
  } else {
    response = await fetch(platform.tokenUrl, { method: "POST", headers, body: form });
  }
  const text = await response.text();

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(`token endpoint returned non-JSON: ${text.slice(0, 200)}`);
  }

  const accessToken = data.access_token;

  if (!response.ok || typeof accessToken !== "string") {
    const message =
      (data.error_description as string | undefined) ??
      (data.error as string | undefined) ??
      (data.message as string | undefined) ??
      text;
    throw new Error(`${platform.label} rejected the code: ${String(message).slice(0, 300)}`);
  }

  return {
    access_token: accessToken,
    refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    expires_in: typeof data.expires_in === "number" ? data.expires_in : undefined,
  };
}

// ---------------------------------------------------------------------------
// Who did we just connect?
// ---------------------------------------------------------------------------

async function lookupIdentity(platform: PlatformMeta, accessToken: string): Promise<Identity> {
  const auth = { authorization: `Bearer ${accessToken}` };

  if (platform.id === "instagram") {
    const response = await fetch(
      `https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&access_token=${encodeURIComponent(accessToken)}`,
    );
    const data = (await response.json()) as {
      data?: Array<{
        id: string;
        name: string;
        access_token: string;
        instagram_business_account?: { id: string; username?: string };
      }>;
    };

    const page = data.data?.find((item) => item.instagram_business_account?.id);
    const instagramAccount = page?.instagram_business_account;
    if (!page || !instagramAccount?.id) {
      throw new Error("no Instagram professional account connected to an accessible Facebook Page was found");
    }

    return {
      name: instagramAccount.username ? `@${instagramAccount.username}` : page.name,
      id: instagramAccount.id,
      extra: { pageId: page.id, instagramUserId: instagramAccount.id },
      accessTokenOverride: page.access_token,
    };
  }

  if (platform.id === "facebook") {
    const response = await fetch(
      `https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token&access_token=${encodeURIComponent(accessToken)}`,
    );
    const data = (await response.json()) as {
      data?: Array<{ id: string; name: string; access_token: string }>;
    };

    const page = data.data?.[0];
    if (!page) throw new Error("no Facebook Page found for this account");

    return {
      name: page.name,
      id: page.id,
      extra: { pageId: page.id },
      accessTokenOverride: page.access_token,
    };
  }

  if (platform.id === "tiktok") {
    const response = await fetch(
      "https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,username",
      { headers: auth },
    );
    const data = (await response.json()) as {
      data?: { user?: { open_id?: string; display_name?: string; username?: string } };
    };

    const user = data.data?.user;
    return {
      name: user?.display_name ?? user?.username ?? null,
      id: user?.open_id ?? null,
      extra: {},
    };
  }

  if (platform.id === "x") {
    const response = await fetch("https://api.x.com/2/users/me", { headers: auth });
    const data = (await response.json()) as { data?: { id?: string; username?: string } };

    return {
      name: data.data?.username ? `@${data.data.username}` : null,
      id: data.data?.id ?? null,
      extra: {},
    };
  }

  const response = await fetch(
    "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
    { headers: auth },
  );
  const data = (await response.json()) as {
    items?: Array<{ id: string; snippet?: { title?: string } }>;
  };

  const channel = data.items?.[0];
  return {
    name: channel?.snippet?.title ?? null,
    id: channel?.id ?? null,
    extra: {},
  };
}
