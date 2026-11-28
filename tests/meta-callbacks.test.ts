import { describe, expect, it } from "vitest";
import { handleMetaDataDeletion, handleMetaDeauthorization } from "../src/meta-callbacks";

const APP_SECRET = "test-only-meta-app-secret";

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signedRequest(userId: string, secret = APP_SECRET): Promise<string> {
  const payload = base64Url(new TextEncoder().encode(JSON.stringify({
    algorithm: "HMAC-SHA256",
    issued_at: Math.floor(Date.now() / 1000),
    user_id: userId,
  })));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
  );
  return `${base64Url(signature)}.${payload}`;
}

function request(path: string, signed: string): Request {
  const form = new FormData();
  form.set("signed_request", signed);
  return new Request(`https://worker.example.com${path}`, { method: "POST", body: form });
}

function fakeEnv(ownerId = "meta-user-123") {
  const calls: Array<{ sql: string; args: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      return {
        sql,
        args: [] as unknown[],
        bind(...args: unknown[]) {
          this.args = args;
          return this;
        },
        async first() {
          if (sql.includes("SELECT extra FROM social_accounts")) {
            return ownerId
              ? { extra: JSON.stringify({ facebookUserId: ownerId }) }
              : null;
          }
          return null;
        },
        async run() {
          calls.push({ sql, args: this.args });
          return { success: true };
        },
      };
    },
    async batch(statements: Array<{ sql: string; args: unknown[] }>) {
      for (const statement of statements) {
        calls.push({ sql: statement.sql, args: statement.args });
      }
      return [];
    },
  };
  return {
    env: { META_APP_SECRET: APP_SECRET, DB: db } as unknown as Parameters<typeof handleMetaDeauthorization>[1],
    calls,
  };
}

describe("Meta privacy callbacks", () => {
  it("rejects an invalid signature without changing database records", async () => {
    const { env, calls } = fakeEnv();
    const signed = await signedRequest("meta-user-123", "different-secret");
    const response = await handleMetaDeauthorization(request("/meta/deauthorize", signed), env);

    expect(response.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("deauthorizes only the Facebook owner matching the signed user ID", async () => {
    const { env, calls } = fakeEnv("meta-user-123");
    const signed = await signedRequest("meta-user-123");
    const response = await handleMetaDeauthorization(request("/meta/deauthorize", signed), env);

    expect(response.status).toBe(200);
    expect(calls.map((call) => call.sql)).toEqual([
      "DELETE FROM social_accounts WHERE platform = ?",
      "DELETE FROM posts WHERE platform = ?",
      "DELETE FROM oauth_states WHERE platform = ?",
    ]);
  });

  it("does not delete a different Facebook owner's records", async () => {
    const { env, calls } = fakeEnv("another-meta-user");
    const signed = await signedRequest("meta-user-123");
    const response = await handleMetaDeauthorization(request("/meta/deauthorize", signed), env);

    expect(response.status).toBe(200);
    expect(calls).toHaveLength(0);
  });

  it("returns Meta's deletion confirmation response for a valid request", async () => {
    const { env } = fakeEnv("meta-user-123");
    const signed = await signedRequest("meta-user-123");
    const response = await handleMetaDataDeletion(request("/meta/data-deletion", signed), env);
    const body = await response.json() as { url: string; confirmation_code: string };

    expect(response.status).toBe(200);
    expect(body.url).toContain("/meta/data-deletion/status?code=");
    expect(body.confirmation_code).toMatch(/^[a-f0-9]{36}$/);
  });
});
