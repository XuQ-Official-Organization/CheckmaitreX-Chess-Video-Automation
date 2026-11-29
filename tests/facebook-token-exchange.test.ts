import { exchangeFacebookLongLivedToken } from "../src/oauth.js";

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function run(): Promise<void> {
  const originalFetch = globalThis.fetch;
  let requestedUrl = "";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedUrl = String(input);
    return new Response(JSON.stringify({
      access_token: "long-lived-user-token",
      token_type: "bearer",
      expires_in: 5_184_000,
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await exchangeFacebookLongLivedToken("app-id", "app-secret", {
      access_token: "short-lived-user-token",
    });
    const url = new URL(requestedUrl);
    assert(result.access_token === "long-lived-user-token", "Should return the exchanged long-lived token");
    assert(result.expires_in === 5_184_000, "Should preserve provider expiry");
    assert(url.searchParams.get("grant_type") === "fb_exchange_token", "Should use Meta token exchange grant");
    assert(url.searchParams.get("client_id") === "app-id", "Should send app id");
    assert(url.searchParams.get("client_secret") === "app-secret", "Should send app secret server-side");
    assert(url.searchParams.get("fb_exchange_token") === "short-lived-user-token", "Should exchange the short-lived token");
  } finally {
    globalThis.fetch = originalFetch;
  }

  console.log("Facebook long-lived token exchange tests passed.");
}

run().catch((error) => {
  console.error(error);
  throw error;
});
