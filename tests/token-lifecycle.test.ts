import { acquireRefreshLock, needsReauthorization, readTokenResponse, releaseRefreshLock } from "../src/token-refresh.js";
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

verifyTikTokRefreshRotation().then(verifyRefreshLockConcurrency).then(() => {
  console.log("Token lifecycle, TikTok rotation, and refresh-lock tests passed.");
}).catch((error) => {
  console.error(error);
  throw error;
});
