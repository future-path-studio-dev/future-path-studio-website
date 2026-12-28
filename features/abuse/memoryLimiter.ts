import type { RateLimiter } from "./types";

// DEVELOPMENT ONLY. Counts attempts in this process's memory, so it is not
// shared between server instances and resets on restart: it is NOT production
// protection. config.ts selects it only when NODE_ENV is "development" and no
// distributed store is configured, and logs that it is in use.

export function createMemoryRateLimiter(now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    async consume(key, limit, windowSeconds) {
      const time = now();
      let entry = windows.get(key);
      if (!entry || entry.resetAt <= time) {
        entry = { count: 0, resetAt: time + windowSeconds * 1000 };
        windows.set(key, entry);
      }
      entry.count += 1;
      if (entry.count > limit) return { status: "limited", retryAfterSeconds: Math.ceil((entry.resetAt - time) / 1000) };
      return { status: "allowed" };
    },
  };
}
