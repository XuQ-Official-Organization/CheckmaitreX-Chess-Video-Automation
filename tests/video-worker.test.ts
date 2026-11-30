import worker from "../src/index";
import type { Env } from "../src/types";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const env = { VIDEO_API_TOKEN: "test-secret" } as Env;

async function call(path: string, method = "GET", body?: string, token?: string): Promise<Response> {
  const headers = new Headers();
  if (token) headers.set("x-api-token", token);
  if (body !== undefined) headers.set("content-type", "application/json");
  return worker.fetch(new Request("https://worker.test" + path, { method, headers, body }), env);
}

async function main() {
  const health = await call("/health");
  assert(health.status === 200, "health endpoint should be public");

  const missingToken = await call("/api/jobs?slot=0", "POST");
  assert(missingToken.status === 401, "job creation must reject a missing token");

  const wrongToken = await call("/jobs", "GET", undefined, "wrong");
  assert(wrongToken.status === 401, "private list endpoints must reject an invalid token");

  const oversizedComplete = await call(
    "/api/jobs/not-a-real-job/complete",
    "POST",
    "x".repeat(64 * 1024 + 1),
    "test-secret",
  );
  assert(oversizedComplete.status === 413, "completion endpoint must reject oversized request bodies");

  const oversizedFailure = await call(
    "/api/jobs/not-a-real-job/fail",
    "POST",
    "x".repeat(8 * 1024 + 1),
    "test-secret",
  );
  assert(oversizedFailure.status === 413, "failure endpoint must reject oversized request bodies");

  const malformedComplete = await call(
    "/api/jobs/not-a-real-job/complete",
    "POST",
    "{",
    "test-secret",
  );
  assert(malformedComplete.status === 400, "completion endpoint must reject malformed JSON");

  console.log("Video Worker API security tests passed.");
}

void main().catch((error) => {
  console.error(error);
  throw error;
});
