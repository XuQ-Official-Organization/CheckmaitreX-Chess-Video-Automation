import type { Env } from "./types";

interface MetaSignedRequest {
  algorithm?: string;
  user_id?: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function base64UrlToBytes(value: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new Error("Invalid signed request encoding");
  }
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function parseSignedRequest(
  request: Request,
  appSecret: string | undefined,
): Promise<MetaSignedRequest | null> {
  if (!appSecret) return null;

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return null;
  }

  const signedRequest = form.get("signed_request");
  if (typeof signedRequest !== "string" || signedRequest.length > 16_384) {
    return null;
  }

  const parts = signedRequest.split(".");
  if (parts.length !== 2) return null;

  try {
    const signature = base64UrlToBytes(parts[0]);
    const payloadBytes = base64UrlToBytes(parts[1]);
    const payloadText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(payloadBytes);
    const payload = JSON.parse(payloadText) as MetaSignedRequest;

    if (payload.algorithm !== "HMAC-SHA256" || typeof payload.user_id !== "string") {
      return null;
    }
    if (!/^[A-Za-z0-9:_-]{1,200}$/.test(payload.user_id)) return null;

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(appSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signature,
      new TextEncoder().encode(parts[1]),
    );

    return valid ? payload : null;
  } catch {
    return null;
  }
}

async function removeFacebookUserData(env: Env, userId: string): Promise<void> {
  const account = await env.DB.prepare(
    "SELECT extra FROM social_accounts WHERE platform = ? LIMIT 1",
  )
    .bind("facebook")
    .first<{ extra: string | null }>();

  if (!account?.extra) return;

  let extra: Record<string, unknown>;
  try {
    extra = JSON.parse(account.extra) as Record<string, unknown>;
  } catch {
    // Do not delete an account whose owner cannot be reliably identified.
    throw new Error("Facebook account ownership metadata is invalid");
  }

  if (typeof extra.facebookUserId !== "string" || extra.facebookUserId.length === 0) {
    // Older connections were saved before owner IDs were recorded. Never report
    // deletion as complete until the account can be mapped to its Meta user.
    throw new Error("Facebook account must be reconnected before its owner can be verified");
  }
  if (extra.facebookUserId !== userId) return;

  await env.DB.batch([
    env.DB.prepare("DELETE FROM social_accounts WHERE platform = ?").bind("facebook"),
    env.DB.prepare("DELETE FROM posts WHERE platform = ?").bind("facebook"),
    env.DB.prepare("DELETE FROM oauth_states WHERE platform = ?").bind("facebook"),
  ]);
}

export async function handleMetaDeauthorization(
  request: Request,
  env: Env,
): Promise<Response> {
  const signed = await parseSignedRequest(request, env.META_APP_SECRET);
  if (!signed?.user_id) {
    return new Response("Invalid signed_request", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  await removeFacebookUserData(env, signed.user_id);
  return new Response("OK", {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

function confirmationCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function handleMetaDataDeletion(
  request: Request,
  env: Env,
): Promise<Response> {
  const signed = await parseSignedRequest(request, env.META_APP_SECRET);
  if (!signed?.user_id) return json({ error: "invalid signed_request" }, 400);

  const code = confirmationCode();
  const now = new Date().toISOString();

  await env.DB.prepare(
    "INSERT INTO meta_data_deletion_requests (confirmation_code, status, requested_at, completed_at) VALUES (?, ?, ?, NULL)",
  )
    .bind(code, "pending", now)
    .run();

  // Complete the account-specific deletion before acknowledging success to Meta.
  // If deletion fails, the request remains pending and Meta receives a 500 response.
  await removeFacebookUserData(env, signed.user_id);

  await env.DB.prepare(
    "UPDATE meta_data_deletion_requests SET status = ?, completed_at = ? WHERE confirmation_code = ?",
  )
    .bind("completed", new Date().toISOString(), code)
    .run();

  const statusUrl = new URL("/meta/data-deletion/status", request.url);
  statusUrl.searchParams.set("code", code);

  return json({ url: statusUrl.toString(), confirmation_code: code });
}

export async function handleMetaDataDeletionStatus(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") ?? "";
  if (!/^[a-f0-9]{36}$/.test(code)) return json({ error: "not_found" }, 404);

  const record = await env.DB.prepare(
    "SELECT status, requested_at, completed_at FROM meta_data_deletion_requests WHERE confirmation_code = ?",
  )
    .bind(code)
    .first<{ status: string; requested_at: string; completed_at: string | null }>();

  if (!record) return json({ error: "not_found" }, 404);

  const result = {
    confirmation_code: code,
    status: record.status,
    requested_at: record.requested_at,
    completed_at: record.completed_at,
  };

  if ((request.headers.get("accept") ?? "").includes("text/html")) {
    const label = record.status === "completed" ? "Deletion completed" : "Deletion pending";
    const details = record.status === "completed"
      ? "The Facebook account connection and associated Facebook publishing records have been deleted."
      : "Your request has been received and is being processed.";
    return new Response(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title></head><body><main><h1>${label}</h1><p>${details}</p><p>Confirmation code: <code>${code}</code></p></main></body></html>`,
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      },
    );
  }

  return json(result);
}
