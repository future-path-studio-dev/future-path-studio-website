import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import type { ProtectedAction, RateLimitScope } from "./types";

// Rate-limit keys never contain a raw IP, email or user id: the value is
// replaced by HMAC-SHA-256 with RATE_LIMIT_KEY_SECRET, so the Redis store
// (a third party) cannot read who is being counted. Emails are trimmed and
// lower-cased first so "A@x.com " and "a@x.com" share a bucket.

/**
 * The network an address is counted under. IPv4: the address. IPv6: its /64,
 * because one subscriber normally controls a whole /64 and could otherwise use
 * a new address for every attempt. IPv4-mapped IPv6 counts as the IPv4 address.
 */
export function ipBucket(ip: string): string {
  const value = ip.trim();
  if (isIP(value) !== 6) return value;
  // URL parsing gives one canonical, lower-case, hex-only spelling.
  const canonical = new URL(`http://[${value.split("%")[0]}]`).hostname.slice(1, -1);
  const [head, tail] = canonical.split("::").map((part) => (part ? part.split(":") : []));
  const groups = tail ? [...head, ...Array<string>(8 - head.length - tail.length).fill("0"), ...tail] : head;
  if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
    return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

const normaliseEmail = (email: string) => email.trim().toLowerCase();

export type RateLimitIdentity = { ip: string; email?: string; userId?: string };

/** The value counted for a scope, or null when a part of it is missing (the caller must then refuse). */
export function scopeIdentity(scope: RateLimitScope, { ip, email, userId }: RateLimitIdentity): string | null {
  const source = ipBucket(ip);
  const address = email ? normaliseEmail(email) : "";
  switch (scope) {
    case "ip":
      return source || null;
    case "email":
      return address || null;
    case "ip_email":
      // A JSON array, so no choice of values can shift the boundary between them.
      return source && address ? JSON.stringify([source, address]) : null;
    case "user":
      return userId?.trim() || null;
  }
}

/** `identity` comes from scopeIdentity(), already normalised. */
export function rateLimitKey(secret: string, action: ProtectedAction, scope: RateLimitScope, identity: string): string {
  const digest = createHmac("sha256", secret).update(`${scope}:${identity}`).digest("hex");
  return `fps:rl:v1:${action}:${scope}:${digest}`;
}
