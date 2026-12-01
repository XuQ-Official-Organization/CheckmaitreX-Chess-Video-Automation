import assert from "node:assert/strict";
import test from "node:test";

import {
  establishBrowserSession,
  getRequestToken,
  REVIEW_SESSION_COOKIE,
} from "../src/auth.ts";

test("query credentials are accepted only for private HTML entry pages", () => {
  const connectUrl = new URL("https://worker.example/connect?token=secret");
  assert.equal(getRequestToken(new Request(connectUrl), connectUrl), "secret");

  const reviewUrl = new URL("https://worker.example/review?token=secret");
  assert.equal(getRequestToken(new Request(reviewUrl), reviewUrl), "secret");

  const apiUrl = new URL("https://worker.example/api/jobs?token=secret");
  assert.equal(getRequestToken(new Request(apiUrl), apiUrl), null);

  const postUrl = new URL("https://worker.example/connect?token=secret");
  assert.equal(
    getRequestToken(new Request(postUrl, { method: "POST" }), postUrl),
    null,
  );
});

test("API credentials are accepted from the dedicated header", () => {
  const url = new URL("https://worker.example/api/jobs");
  const request = new Request(url, { headers: { "x-api-token": "api-secret" } });
  assert.equal(getRequestToken(request, url), "api-secret");
});

test("browser session cookie is decoded and accepted", () => {
  const url = new URL("https://worker.example/oauth/start/facebook");
  const request = new Request(url, {
    headers: { cookie: `${REVIEW_SESSION_COOKIE}=cookie%2Bsecret` },
  });
  assert.equal(getRequestToken(request, url), "cookie+secret");
});

test("session establishment removes the token from the URL and sets secure cookie flags", async () => {
  const url = new URL("https://worker.example/connect?token=secret&tab=accounts");
  const response = establishBrowserSession(url, "secret");
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("location"), "https://worker.example/connect?tab=accounts");
  const cookie = response.headers.get("set-cookie") ?? "";
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.match(cookie, /Max-Age=3600/);
  assert.equal(cookie.includes("token=secret"), false);
});
