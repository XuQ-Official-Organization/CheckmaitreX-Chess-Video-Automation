import type { Env } from "./types";
import { decryptToken, encryptToken } from "./crypto";

interface StoredAccount {
  platform: string;
  account_name: string | null;
  external_id: string | null;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  refresh_expires_at: string | null;
  extra: string | null;
}

interface RefreshedToken {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  refresh_expires_in?: number;
}

function secret(env: Env, name: string): string {
  const value = (env as unknown as Record<string, unknown>)[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing Worker secret: ${name}`);
  }
  return value.trim();
}

export async function readTokenResponse(response: Response, platform: string): Promise<RefreshedToken> {
  const raw = await response.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error(`${platform} token refresh returned non-JSON`);
  }

  const rawError = typeof data.error === "string" ? data.error : "token_refresh_failed";
  const safeError = rawError.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80) || "token_refresh_failed";
  if (!response.ok || typeof data.access_token !== "string" || !data.access_token.trim()) {
    throw new Error(`${platform} token refresh failed (HTTP ${response.status}; ${safeError}).`);
  }
  if (typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in) || data.expires_in <= 0) {
    throw new Error(`${platform} token refresh returned an invalid expiry.`);
  }
  if (typeof data.refresh_expires_in === "number" && data.refresh_expires_in <= 0) {
    throw new Error(`${platform} refresh token has expired; reauthorization is required.`);
  }
  if (platform === "tiktok" &&
      (typeof data.refresh_token !== "string" || !data.refresh_token ||
       typeof data.refresh_expires_in !== "number" ||
       !Number.isFinite(data.refresh_expires_in) || data.refresh_expires_in <= 0)) {
    throw new Error("TikTok refresh response omitted its rotated refresh token or expiry; reconnect is required.");
  }

  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === "string" && data.refresh_token
      ? data.refresh_token
      : undefined,
    expires_in: data.expires_in,
    refresh_expires_in:
      typeof data.refresh_expires_in === "number" &&
      Number.isFinite(data.refresh_expires_in) &&
      data.refresh_expires_in > 0
        ? data.refresh_expires_in
        : undefined,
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

  const response = await fetch(endpoint, { method: "POST", headers, body: form, signal: AbortSignal.timeout(20_000) });
  return readTokenResponse(response, platform);
}

export function needsReauthorization(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /invalid_grant|invalid_token|refresh token.*(expired|revoked|invalid)|token has been revoked|reauthorization is required|reauthorization_required/i.test(message);
}

const REFRESH_LOCK_SECONDS = 45;

export async function acquireRefreshLock(env: Env, platform: string): Promise<string | null> {
  const lockId = crypto.randomUUID();
  const now = new Date().toISOString();
  const until = new Date(Date.now() + REFRESH_LOCK_SECONDS * 1000).toISOString();
  const result = await env.DB.prepare(
    `UPDATE social_accounts
     SET refresh_lock_id = ?, refresh_lock_until = ?
     WHERE platform = ?
       AND (refresh_lock_until IS NULL OR refresh_lock_until < ?)`,
  )
    .bind(lockId, until, platform, now)
    .run();
  return result.meta.changes === 1 ? lockId : null;
}

export async function releaseRefreshLock(env: Env, platform: string, lockId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE social_accounts
     SET refresh_lock_id = NULL, refresh_lock_until = NULL
     WHERE platform = ? AND refresh_lock_id = ?`,
  )
    .bind(platform, lockId)
    .run();
}

async function markConnectionHealthy(env: Env, platform: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE social_accounts SET token_status = 'connected', last_error = NULL WHERE platform = ?",
  )
    .bind(platform)
    .run();
}

async function markConnectionNeedsReauthorization(env: Env, platform: string, message: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE social_accounts SET token_status = 'reauthorization_required', last_error = ? WHERE platform = ?",
  )
    .bind(message, platform)
    .run();
}

export async function accountForPublishing(env: Env, row: StoredAccount): Promise<Record<string, unknown>> {
  const passphrase = secret(env, "TOKEN_ENCRYPTION_KEY");
  const accessToken = await decryptToken(passphrase, row.access_token);

  // Meta Page tokens do not use the OAuth refresh-token grant. Validate the
  // Page token with the Graph API instead of assuming that a missing expiry
  // means the connection is permanent.
  if (row.platform === "facebook") {
    const response = await fetch(
      "https://graph.facebook.com/v27.0/me?fields=id,name",
      {
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(20_000),
      },
    );
    const body = await response.json().catch(() => ({})) as {
      id?: string;
      error?: { message?: string; code?: number; error_subcode?: number };
    };
    if (!response.ok || !body.id) {
      const providerCode = body.error?.code;
      if (providerCode === 190) {
        throw new Error("Facebook Page token is invalid or expired; reauthorization is required.");
      }
      throw new Error(`Facebook Page token validation failed (HTTP ${response.status}).`);
    }
    await markConnectionHealthy(env, row.platform);
    return {
      access_token: accessToken,
      external_id: row.external_id,
      extra: JSON.parse(row.extra ?? "{}"),
    };
  }

  // OAuth providers should return expires_in. Do not silently treat a missing
  // expiry as an indefinitely valid access token.
  if (!row.expires_at) {
    throw new Error("Access-token expiry is unknown; reconnect this account to restore managed renewal.");
  }

  const expiresAt = Date.parse(row.expires_at);
  if (!Number.isFinite(expiresAt)) {
    throw new Error("Stored access-token expiry is invalid; reconnect this account.");
  }

  // A refresh token can expire before the current access token. Continue using
  // a still-valid access token, but surface reauthorization before it expires.
  const refreshExpiresAt = row.refresh_expires_at ? Date.parse(row.refresh_expires_at) : null;
  const refreshUnavailable = !row.refresh_token ||
    (refreshExpiresAt !== null && (!Number.isFinite(refreshExpiresAt) || refreshExpiresAt <= Date.now()));
  const refreshUnavailableMessage =
    "Refresh token is missing or expired; reauthorization is required before the access token expires.";

  // Refresh five minutes early to avoid expiry during a long video upload.
  if (Date.now() < expiresAt - 5 * 60 * 1000) {
    if (refreshUnavailable) {
      await markConnectionNeedsReauthorization(env, row.platform, refreshUnavailableMessage);
    } else {
      await markConnectionHealthy(env, row.platform);
    }
    return {
      access_token: accessToken,
      external_id: row.external_id,
      extra: JSON.parse(row.extra ?? "{}"),
    };
  }

  if (refreshUnavailable) {
    throw new Error(refreshUnavailableMessage);
  }

  const lockId = await acquireRefreshLock(env, row.platform);
  if (!lockId) {
    // Another request may already be refreshing this account. Re-read once;
    // if its refreshed access token is now valid, use it instead of racing.
    const latest = await env.DB.prepare(
      `SELECT platform, account_name, external_id, access_token, refresh_token,
              expires_at, refresh_expires_at, extra
       FROM social_accounts WHERE platform = ?`,
    ).bind(row.platform).first<StoredAccount>();
    if (latest?.expires_at && Date.parse(latest.expires_at) > Date.now() + 5 * 60 * 1000) {
      const latestToken = await decryptToken(passphrase, latest.access_token);
      return {
        access_token: latestToken,
        external_id: latest.external_id,
        extra: JSON.parse(latest.extra ?? "{}"),
      };
    }
    throw new Error("Token refresh is already in progress; retry this account shortly.");
  }

  try {
    // Re-read after taking the lock. A previous request may have refreshed
    // between the initial account query and lock acquisition.
    const latest = await env.DB.prepare(
      `SELECT platform, account_name, external_id, access_token, refresh_token,
              expires_at, refresh_expires_at, extra
       FROM social_accounts WHERE platform = ? AND refresh_lock_id = ?`,
    ).bind(row.platform, lockId).first<StoredAccount>();
    if (!latest) throw new Error("Unable to confirm token refresh lock.");

    if (latest.expires_at && Date.parse(latest.expires_at) > Date.now() + 5 * 60 * 1000) {
      const latestToken = await decryptToken(passphrase, latest.access_token);
      await markConnectionHealthy(env, row.platform);
      return {
        access_token: latestToken,
        external_id: latest.external_id,
        extra: JSON.parse(latest.extra ?? "{}"),
      };
    }

    if (!latest.refresh_token) {
      throw new Error("No refresh token is stored; reconnect this account.");
    }
    if (latest.refresh_expires_at) {
      const refreshExpiresAt = Date.parse(latest.refresh_expires_at);
      if (!Number.isFinite(refreshExpiresAt) || refreshExpiresAt <= Date.now()) {
        throw new Error("Refresh token expired; reauthorization is required.");
      }
    }

    const currentRefreshToken = await decryptToken(passphrase, latest.refresh_token);
    const refreshed = await refreshToken(env, latest.platform, currentRefreshToken);
    const encryptedAccess = await encryptToken(passphrase, refreshed.access_token);
    // Persist rotated refresh token and access token in one conditional write.
    const encryptedRefresh = refreshed.refresh_token
      ? await encryptToken(passphrase, refreshed.refresh_token)
      : latest.refresh_token;
    const now = Date.now();
    const nextExpiry = new Date(now + refreshed.expires_in * 1000).toISOString();
    const nextRefreshExpiry = refreshed.refresh_expires_in
      ? new Date(now + refreshed.refresh_expires_in * 1000).toISOString()
      : latest.refresh_expires_at;

    const saved = await env.DB.prepare(
      `UPDATE social_accounts
       SET access_token = ?, refresh_token = ?, expires_at = ?,
           refresh_expires_at = ?, token_status = 'connected',
           last_refreshed_at = ?, last_error = NULL
       WHERE platform = ? AND refresh_lock_id = ?`,
    )
      .bind(
        encryptedAccess,
        encryptedRefresh,
        nextExpiry,
        nextRefreshExpiry,
        new Date(now).toISOString(),
        latest.platform,
        lockId,
      )
      .run();
    if (saved.meta.changes !== 1) {
      throw new Error("Token refresh lock was lost before the refreshed credentials could be saved.");
    }

    return {
      // Use the newly issued credential for this publishing request. The
      // previous accessToken may already be expired at this point.
      access_token: refreshed.access_token,
      external_id: latest.external_id,
      extra: JSON.parse(latest.extra ?? "{}"),
    };
  } finally {
    await releaseRefreshLock(env, row.platform, lockId);
  }
}

/** Returns publish credentials; failures are reported per platform without exposing tokens. */
export async function getPublishAccounts(env: Env): Promise<Record<string, unknown>> {
  const rows = await env.DB.prepare(
    `SELECT platform, account_name, external_id, access_token, refresh_token,
            expires_at, refresh_expires_at, extra
     FROM social_accounts`,
  ).all<StoredAccount>();

  const accounts: Record<string, unknown> = {};
  for (const row of rows.results ?? []) {
    try {
      accounts[row.platform] = await accountForPublishing(env, row);
    } catch (error) {
      const message = (error as Error).message.slice(0, 300);
      const status = needsReauthorization(error) || /reauthorization is required|reconnect this account/i.test(message)
        ? "reauthorization_required"
        : "refresh_error";
      await env.DB.prepare(
        "UPDATE social_accounts SET token_status = ?, last_error = ? WHERE platform = ?",
      )
        .bind(status, message, row.platform)
        .run();
      accounts[row.platform] = {
        refresh_error: message,
        external_id: row.external_id,
      };
    }
  }
  return accounts;
}
