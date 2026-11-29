import { needsReauthorization } from "../src/token-refresh.js";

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
