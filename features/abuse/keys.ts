import { createHmac } from "node:crypto";
import type { ProtectedAction, RateLimitScope } from "./types";

// Rate-limit keys never contain a raw IP, email or user id: the value is
// replaced by HMAC-SHA-256 with RATE_LIMIT_KEY_SECRET, so the Redis store
// (a third party) cannot read who is being counted. Emails are trimmed and
// lower-cased first so "A@x.com " and "a@x.com" share a bucket.

export function normaliseIdentity(scope: RateLimitScope, value: string): string {
  return scope === "email" ? value.trim().toLowerCase() : value.trim();
}

export function rateLimitKey(secret: string, action: ProtectedAction, scope: RateLimitScope, value: string): string {
  const digest = createHmac("sha256", secret).update(`${scope}:${normaliseIdentity(scope, value)}`).digest("hex");
  return `fps:rl:v1:${action}:${scope}:${digest}`;
}
