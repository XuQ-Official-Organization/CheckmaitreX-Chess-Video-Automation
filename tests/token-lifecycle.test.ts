import { accountForPublishing, acquireRefreshLock, needsReauthorization, readTokenResponse, releaseRefreshLock } from "../src/token-refresh.js";
import { encryptToken } from "../src/crypto.js";
import type { Env } from "../src/types.js";

function assert(actual: boolean, expected: boolean, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${expected}, received ${actual}`);
  }
}

assert(
  needsReauthorization(new Error("Facebook Page token is invalid or expired; reauthorization is required.")),
  true,
  "Revoked Facebook Page token requires reauthorization",
);
assert(
  needsReauthorization(new Error("invalid_grant")),
  true,
  "OAuth invalid_grant requires reauthorization",
);
assert(
  needsReauthorization(new Error("Refresh token expired; reauthorization is required.")),
  true,
  "Expired refresh token requires reauthorization",
);
assert(
  needsReauthorization(new Error("HTTP 503 service unavailable")),
  false,
  "Transient provider outage must not be classified as reauthorization",
);
assert(
  needsReauthorization(new Error("Network timeout")),
  false,
  "Network timeout must not be classified as reauthorization",
);

console.log("Token lifecycle classification tests passed.");

async function verifyTikTokRefreshRotation(): Promise<void> {
  const rotated = await readTokenResponse(
    new Response(JSON.stringify({
      access_token: "new-access-token",
      refresh_token: "new-refresh-token",
      expires_in: 7200,
      refresh_expires_in: 15_552_000,
    }), { status: 200 }),
    "tiktok",
  );
  assert(rotated.refresh_token === "new-refresh-token", true, "TikTok rotated refresh token must be returned");
  assert(rotated.refresh_expires_in === 15_552_000, true, "TikTok refresh expiry must be preserved");

  let rejected = false;
  try {
    await readTokenResponse(
      new Response(JSON.stringify({ access_token: "new-access-token", expires_in: 7200 }), { status: 200 }),
      "tiktok",
    );
  } catch {
    rejected = true;
  }
  assert(rejected, true, "TikTok refresh without rotation metadata must fail closed");
}

class RefreshFlowDatabase {
  account: Record<string, unknown>;
  lockId: string | null = null;

  constructor(account: Record<string, unknown>) {
    this.account = account;
  }

  prepare(sql: string) {
    return {
      bind: (...values: unknown[]) => ({
        first: async () => {
          if (sql.includes("WHERE platform = ? AND refresh_lock_id = ?")) {
            const [platform, lockId] = values as string[];
            return this.account.platform === platform && this.lockId === lockId
              ? { ...this.account }
              : null;
          }
          throw new Error("Unexpected SELECT in refresh-flow test");
        },
        run: async () => {
          if (sql.includes("SET refresh_lock_id = ?, refresh_lock_until = ?")) {
            const [lockId] = values as string[];
            if (this.lockId !== null) return { meta: { changes: 0 } };
            this.lockId = lockId;
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET access_token = ?, refresh_token = ?, expires_at = ?")) {
            const [access, refresh, expires, refreshExpires, refreshedAt, platform, lockId] = values as string[];
            if (this.account.platform !== platform || this.lockId !== lockId) {
              return { meta: { changes: 0 } };
            }
            Object.assign(this.account, {
              access_token: access,
              refresh_token: refresh,
              expires_at: expires,
              refresh_expires_at: refreshExpires,
              last_refreshed_at: refreshedAt,
              token_status: "connected",
              last_error: null,
            });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET refresh_lock_id = NULL")) {
            const [platform, lockId] = values as string[];
            if (this.account.platform === platform && this.lockId === lockId) {
              this.lockId = null;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          throw new Error("Unexpected write in refresh-flow test");
        },
      }),
    };
  }
}

class ConnectionStatusDatabase {
  status = "";
  lastError: string | null = null;

  prepare(sql: string) {
    return {
      bind: (...values: unknown[]) => ({
        run: async () => {
          if (sql.includes("token_status = 'reauthorization_required'")) {
            this.status = "reauthorization_required";
            this.lastError = String(values[0]);
            return { meta: { changes: 1 } };
          }
          if (sql.includes("token_status = 'connected'")) {
            this.status = "connected";
            this.lastError = null;
            return { meta: { changes: 1 } };
          }
          throw new Error("Unexpected connection-status update");
        },
      }),
    };
  }
}

async function verifyValidAccessTokenSurvivesExpiredRefreshToken(): Promise<void> {
  const passphrase = "test-only-passphrase";
  const accessToken = "still-valid-access-token";
  const row = {
    platform: "youtube",
    account_name: "Test channel",
    external_id: "channel-1",
    access_token: await encryptToken(passphrase, accessToken),
    refresh_token: await encryptToken(passphrase, "expired-refresh-token"),
    expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    refresh_expires_at: new Date(Date.now() - 60_000).toISOString(),
    extra: "{}",
  };
  const db = new ConnectionStatusDatabase();
  const env = { DB: db, TOKEN_ENCRYPTION_KEY: passphrase } as unknown as Env;
  const account = await accountForPublishing(env, row as never);
  assert(account.access_token === accessToken, true, "A valid access token remains usable after refresh-token expiry");
  assert(db.status === "reauthorization_required", true, "Expired refresh token must be visible in connection status");
  assert(Boolean(db.lastError), true, "Refresh-token expiry warning must be retained for the account owner");
}

async function verifyPublishingReceivesNewlyRefreshedToken(): Promise<void> {
  const passphrase = "test-only-passphrase";
  const row = {
    platform: "youtube",
    account_name: "Test channel",
    external_id: "channel-1",
    access_token: await encryptToken(passphrase, "old-expired-access-token"),
    refresh_token: await encryptToken(passphrase, "stored-refresh-token"),
    expires_at: new Date(Date.now() - 60_000).toISOString(),
    refresh_expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    extra: "{}",
  };
  const encryptedOldAccess = row.access_token;
  const db = new RefreshFlowDatabase(row);
  const env = {
    DB: db,
    TOKEN_ENCRYPTION_KEY: passphrase,
    GOOGLE_CLIENT_ID: "test-client-id",
    GOOGLE_CLIENT_SECRET: "test-client-secret",
  } as unknown as Env;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    access_token: "new-refreshed-access-token",
    expires_in: 3600,
  }), { status: 200 })) as typeof fetch;

  try {
    const account = await accountForPublishing(env, row as never);
    assert(
      account.access_token === "new-refreshed-access-token",
      true,
      "Publishing must receive the newly refreshed access token, not the expired token",
    );
    assert(
      typeof db.account.access_token === "string" && db.account.access_token !== encryptedOldAccess,
      true,
      "New access token must also be persisted encrypted",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

class RefreshLockDatabase {
  lockId: string | null = null;
  lockUntil: string | null = null;

  prepare(sql: string) {
    return {
      bind: (...values: unknown[]) => ({
        run: async () => {
          if (sql.includes("SET refresh_lock_id = ?")) {
            const [id, until, _platform, now] = values as string[];
            if (this.lockUntil === null || this.lockUntil < now) {
              this.lockId = id;
              this.lockUntil = until;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          if (sql.includes("SET refresh_lock_id = NULL")) {
            const [_platform, id] = values as string[];
            if (this.lockId === id) {
              this.lockId = null;
              this.lockUntil = null;
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
          throw new Error("Unexpected SQL in refresh-lock test");
        },
      }),
    };
  }
}

async function verifyRefreshLockConcurrency(): Promise<void> {
  const db = new RefreshLockDatabase();
  const env = { DB: db } as unknown as Env;
  const claims = await Promise.all([
    acquireRefreshLock(env, "tiktok"),
    acquireRefreshLock(env, "tiktok"),
  ]);
  assert(claims.filter(Boolean).length === 1, true, "Only one concurrent refresh may acquire the lease");
  const owner = claims.find((value): value is string => value !== null);
  if (!owner) throw new Error("Expected one refresh lock owner");
  await releaseRefreshLock(env, "tiktok", owner);
  const nextOwner = await acquireRefreshLock(env, "tiktok");
  assert(Boolean(nextOwner), true, "A released refresh lease can be acquired again");
}

verifyTikTokRefreshRotation().then(verifyValidAccessTokenSurvivesExpiredRefreshToken).then(verifyPublishingReceivesNewlyRefreshedToken).then(verifyRefreshLockConcurrency).then(() => {
  console.log("Token lifecycle, refresh-expiry grace, refreshed publishing credential, TikTok rotation, and refresh-lock tests passed.");
}).catch((error) => {
  console.error(error);
  throw error;
});
