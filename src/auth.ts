export const REVIEW_SESSION_COOKIE = "chess_review_session";

function cookieValue(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    const key = part.slice(0, separator).trim();
    if (key !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

/** API credentials use headers; browser sessions use a short-lived HttpOnly cookie. */
export function getRequestToken(request: Request, url: URL): string | null {
  const header = request.headers.get("x-api-token");
  if (header) return header.trim();

  const authorization = request.headers.get("authorization");
  if (authorization?.toLowerCase().startsWith("bearer ")) {
    return authorization.slice(7).trim();
  }

  const session = cookieValue(request, REVIEW_SESSION_COOKIE);
  if (session) return session;

  // Query-string credentials are accepted only once, to establish a browser
  // session on the two private HTML entry pages. API routes never accept them.
  if (
    request.method.toUpperCase() === "GET" &&
    (url.pathname === "/connect" || url.pathname === "/review")
  ) {
    const queryToken = url.searchParams.get("token");
    return queryToken ? queryToken.trim() : null;
  }
  return null;
}

export function establishBrowserSession(url: URL, token: string): Response {
  const cleanUrl = new URL(url);
  cleanUrl.searchParams.delete("token");
  return new Response(null, {
    status: 302,
    headers: {
      location: cleanUrl.toString(),
      "set-cookie": `${REVIEW_SESSION_COOKIE}=${encodeURIComponent(token)}; Max-Age=3600; Path=/; HttpOnly; Secure; SameSite=Strict`,
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
    },
  });
}
