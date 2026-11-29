import type { Env } from "./types";
import { decryptToken, encryptToken } from "./crypto";

interface StoredAccount {
  platform: string;
  account_name: string | null;
  external_id: string | null;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  extra: string | null;
}

interface RefreshedToken {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
}

function secret(env: Env, name: string): string {
  const value = (env as unknown as Record<string, unknown>)[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing Worker secret: ${name}`);
  }
  return value.trim();
}

async function readTokenResponse(response: Response, platform: string): Promise<RefreshedToken> {
  const raw = await response.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error(`${platform} token refresh returned non-JSON`);
  }

  if (!response.ok || typeof data.access_token !== "string") {
    const message =
      (typeof data.error_description === "string" && data.error_description) ||
      (typeof data.error === "string" && data.error) ||
      (typeof data.message === "string" && data.message) ||
      `HTTP ${response.status}`;
    throw new Error(`${platform} token refresh failed: ${message.slice(0, 240)}`);
  }

  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    expires_in: typeof data.expires_in === "number" ? data.expires_in : undefined,
  };
}

async function refreshToken(
  env: Env,
  platform: string,
  refreshTokenValue: string,
): Promise<RefreshedToken> {
  const form = new URLSearchParams();
  form.set("grant_type", "refresh_token");
  form.set("refresh_token", refreshTokenValue);

  let endpoint: string;
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  };

  if (platform === "tiktok") {
    endpoint = "https://open.tiktokapis.com/v2/oauth/token/";
    form.set("client_key", secret(env, "TIKTOK_CLIENT_KEY"));
    form.set("client_secret", secret(env, "TIKTOK_CLIENT_SECRET"));
  } else if (platform === "x") {
    endpoint = "https://api.x.com/2/oauth2/token";
    const clientId = secret(env, "X_CLIENT_ID");
    const clientSecret = secret(env, "X_CLIENT_SECRET");
    headers.authorization = `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
    form.set("client_id", clientId);
  } else if (platform === "youtube") {
    endpoint = "https://oauth2.googleapis.com/token";
    form.set("client_id", secret(env, "GOOGLE_CLIENT_ID"));
    form.set("client_secret", secret(env, "GOOGLE_CLIENT_SECRET"));
  } else {
    throw new Error(`Token refresh is not supported for ${platform}`);
  }

  const response = await fetch(endpoint, { method: "POST", headers, body: form });
  return readTokenResponse(response, platform);
}

async function accountForPublishing(env: Env, row: StoredAccount): Promise<Record<string, unknown>> {
  const passphrase = secret(env, "TOKEN_ENCRYPTION_KEY");
  let accessToken = await decryptToken(passphrase, row.access_token);

  // Facebook Page tokens are stored separately from the short-lived user token.
  // They are not refreshed through the generic OAuth refresh-token grant.
  if (row.platform === "facebook" || row.platform === "instagram" || !row.expires_at) {
    return {
      access_token: accessToken,
      external_id: row.external_id,
      extra: row.extra ? JSON.parse(row.extra) : {},
    };
  }

  const expiresAt = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAt)) {
    throw new Error("Stored token expiry is invalid; reconnect this account.");
  }

  // Refresh five minutes early to avoid expiry during a long video upload.
  if (Date.now() < expiresAt - 5 * 60 * 1000) {
    return {
      access_token: accessToken,
      external_id: row.external_id,
      extra: row.extra ? JSON.parse(row.extra) : {},
    };
  }

  if (!row.refresh_token) {
    throw new Error("No refresh token is stored; reconnect this account.");
  }

  const storedRefreshToken = await decryptToken(passphrase, row.refresh_token);
  const refreshed = await refreshToken(env, row.platform, storedRefreshToken);
  accessToken = refreshed.access_token;

  const encryptedAccess = await encryptToken(passphrase, refreshed.access_token);
  const encryptedRefresh = refreshed.refresh_token
    ? await encryptToken(passphrase, refreshed.refresh_token)
    : row.refresh_token;
  const nextExpiry = refreshed.expires_in
    ? new Date(Date.now() + refreshed.expires_in * 1000).toISOString()
    : row.expires_at;

  await env.DB.prepare(
    "UPDATE social_accounts SET access_token = ?, refresh_token = ?, expires_at = ? WHERE platform = ?",
  )
    .bind(encryptedAccess, encryptedRefresh, nextExpiry, row.platform)
    .run();

  return {
    access_token: accessToken,
    external_id: row.external_id,
    extra: row.extra ? JSON.parse(row.extra) : {},
  };
}

/** Returns only publish credentials; refresh failures are reported per platform. */
export async function getPublishAccounts(env: Env): Promise<Record<string, unknown>> {
  const rows = await env.DB.prepare(
    "SELECT platform, account_name, external_id, access_token, refresh_token, expires_at, extra FROM social_accounts",
  ).all<StoredAccount>();

  const accounts: Record<string, unknown> = {};
  for (const row of rows.results ?? []) {
    try {
      accounts[row.platform] = await accountForPublishing(env, row);
    } catch (error) {
      accounts[row.platform] = {
        refresh_error: (error as Error).message.slice(0, 300),
        external_id: row.external_id,
      };
    }
  }
  return accounts;
}
