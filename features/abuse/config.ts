import "server-only";

import { randomBytes } from "node:crypto";
import { readGateKey, type GateKey } from "@/features/submissions/gateToken";
import { createMemoryRateLimiter } from "./memoryLimiter";
import { createTurnstileVerifier, isTurnstileTestSecret, isTurnstileTestSiteKey } from "./turnstile";
import type { CaptchaVerifier, RateLimiter } from "./types";
import { createUpstashRateLimiter } from "./upstash";

// Chooses how protected actions are guarded, from server environment
// variables (names only are documented; values are never logged):
//
//   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN   distributed rate limits
//   RATE_LIMIT_KEY_SECRET                              HMAC key for limit keys (≥ 32 chars)
//   TURNSTILE_SECRET_KEY, TURNSTILE_ALLOWED_HOSTNAMES  CAPTCHA (comma-separated hostnames)
//   SUBMISSION_GATE_KEY_ID, SUBMISSION_GATE_KEY        database submission gate; required
//                                                      for public submissions (contact,
//                                                      booking, resource enquiry) in every
//                                                      mode, not needed for auth actions
//
// Modes:
//   "enforcing"     every variable above (except the gate) is present and valid.
//                   Public submissions additionally need the gate key; without
//                   it they are refused (guard returns "unavailable").
//   "development"   NODE_ENV=development and NONE of them is set: in-memory
//                   limiter, no CAPTCHA. Logged once. Never chosen by a
//                   production build (next build / next start / Vercel).
//   "misconfigured" anything else, including a production build with nothing
//                   configured or a partial configuration. Every protected
//                   action then fails closed ("unavailable"). Logged once.

export type AbuseConfig =
  | { mode: "enforcing"; limiter: RateLimiter; captcha: CaptchaVerifier; keySecret: string; gate: GateKey | null; onVercel: boolean }
  | { mode: "development"; limiter: RateLimiter; captcha: null; keySecret: string; gate: GateKey | null; onVercel: boolean }
  | { mode: "misconfigured"; problems: string[] };

const NAMES = [
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "RATE_LIMIT_KEY_SECRET",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_ALLOWED_HOSTNAMES",
] as const;

export function buildAbuseConfig(env: Record<string, string | undefined>, fetchImpl: typeof fetch = fetch): AbuseConfig {
  const value = (name: string) => env[name]?.trim() || undefined;
  const present = NAMES.filter((name) => value(name));
  const onVercel = env.VERCEL === "1";
  const gate = readGateKey(env);
  if (gate === "invalid") return { mode: "misconfigured", problems: ["SUBMISSION_GATE_KEY_ID/SUBMISSION_GATE_KEY invalid"] };

  if (present.length === 0) {
    if (env.NODE_ENV === "development") {
      return { mode: "development", limiter: createMemoryRateLimiter(), captcha: null, keySecret: randomBytes(32).toString("hex"), gate, onVercel };
    }
    return { mode: "misconfigured", problems: ["no abuse-protection configuration"] };
  }

  const problems: string[] = NAMES.filter((name) => !value(name)).map((name) => `${name} missing`);
  const url = value("UPSTASH_REDIS_REST_URL");
  if (url) {
    try {
      if (new URL(url).protocol !== "https:") problems.push("UPSTASH_REDIS_REST_URL must use https");
    } catch {
      problems.push("UPSTASH_REDIS_REST_URL invalid");
    }
  }
  const keySecret = value("RATE_LIMIT_KEY_SECRET");
  if (keySecret && keySecret.length < 32) problems.push("RATE_LIMIT_KEY_SECRET too short");
  const secret = value("TURNSTILE_SECRET_KEY");
  // Cloudflare's test keys always pass (or always fail): they are never
  // protection. Any Vercel deployment (Preview included) can be reached from
  // the internet and shares the hosted dev Supabase project, whose own CAPTCHA
  // needs real tokens, so test keys are refused there. They remain usable for
  // local development and CI against the local stack.
  const onAnyVercel = onVercel || Boolean(env.VERCEL_ENV);
  if (secret && isTurnstileTestSecret(secret) && onAnyVercel) {
    problems.push("TURNSTILE_SECRET_KEY is a Cloudflare test secret on a Vercel deployment");
  }
  const siteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  if (siteKey && isTurnstileTestSiteKey(siteKey) && onAnyVercel) {
    problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY is a Cloudflare test sitekey on a Vercel deployment");
  }
  const hostnames = (value("TURNSTILE_ALLOWED_HOSTNAMES") ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (value("TURNSTILE_ALLOWED_HOSTNAMES") && hostnames.length === 0) problems.push("TURNSTILE_ALLOWED_HOSTNAMES empty");
  if (problems.length > 0) return { mode: "misconfigured", problems };

  return {
    mode: "enforcing",
    limiter: createUpstashRateLimiter({ url: url!, token: value("UPSTASH_REDIS_REST_TOKEN")!, fetchImpl }),
    captcha: createTurnstileVerifier({ secret: secret!, allowedHostnames: hostnames, fetchImpl }),
    keySecret: keySecret!,
    gate,
    onVercel,
  };
}

let cached: AbuseConfig | null = null;

export function getAbuseConfig(): AbuseConfig {
  if (cached) return cached;
  cached = buildAbuseConfig(process.env);
  if (cached.mode === "development") {
    console.warn("Abuse protection: development mode (in-memory limiter, no CAPTCHA). Not distributed; never used in production builds.");
  } else if (cached.mode === "misconfigured") {
    // Names of missing variables only, never values.
    console.error("Abuse protection is not configured; protected actions are refused:", cached.problems.join("; "));
  }
  return cached;
}
