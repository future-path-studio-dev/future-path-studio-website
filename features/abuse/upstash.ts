import { errorSummary } from "@/lib/errorSummary";
import type { RateLimiter, RateLimitResult } from "./types";

// Fixed-window rate limiter on the Upstash Redis REST API, without an SDK
// dependency. One atomic transaction (POST /multi-exec) per check:
//   SET key 0 PX <window> NX; INCR key; PTTL key
// The first attempt in a window creates the key with its expiry; INCR keeps
// that expiry, so later attempts only count. SET … PX … NX has been in Redis
// since 2.6.12 (an earlier draft used PEXPIRE … NX, which needs Redis 7 and
// which Upstash does not document; an unsupported command would discard the
// whole transaction and refuse every protected action).
//
// Unlike @upstash/ratelimit, whose timeout lets the request through, every
// failure here is "unavailable": a timeout, network error, non-200 status, a
// per-command {"error"} or an unexpected shape. The caller fails closed.
// Keys are already HMAC digests (keys.ts); nothing personal reaches Redis.

type Options = { url: string; token: string; timeoutMs?: number; fetchImpl?: typeof fetch };

export function createUpstashRateLimiter({ url, token, timeoutMs = 1000, fetchImpl = fetch }: Options): RateLimiter {
  const endpoint = `${url.replace(/\/+$/, "")}/multi-exec`;
  return {
    async consume(key, limit, windowSeconds): Promise<RateLimitResult> {
      let body: unknown;
      try {
        const response = await fetchImpl(endpoint, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify([
            ["SET", key, "0", "PX", String(windowSeconds * 1000), "NX"],
            ["INCR", key],
            ["PTTL", key],
          ]),
          signal: AbortSignal.timeout(timeoutMs),
          cache: "no-store",
        });
        if (response.status !== 200) {
          console.error("Rate limiter request failed", `status=${response.status}`);
          return { status: "unavailable" };
        }
        body = await response.json();
      } catch (error) {
        console.error("Rate limiter request failed", errorSummary(error));
        return { status: "unavailable" };
      }

      if (!Array.isArray(body) || body.length !== 3) {
        console.error("Rate limiter returned an unexpected response");
        return { status: "unavailable" };
      }
      const [, count, ttl] = body.map((entry) =>
        entry && typeof entry === "object" && "result" in entry && !("error" in entry) ? (entry as { result: unknown }).result : undefined,
      );
      if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || typeof ttl !== "number") {
        console.error("Rate limiter returned an unexpected response");
        return { status: "unavailable" };
      }
      if (count > limit) {
        const retryAfterSeconds = ttl > 0 ? Math.ceil(ttl / 1000) : windowSeconds;
        return { status: "limited", retryAfterSeconds };
      }
      return { status: "allowed" };
    },
  };
}
