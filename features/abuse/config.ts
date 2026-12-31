import "server-only";

import { randomBytes } from "node:crypto";
import { readGateKey, type GateKey } from "@/features/submissions/gateToken";
import { createMemoryRateLimiter } from "./memoryLimiter";
import { createTurnstileVerifier, isTurnstileTestKey } from "./turnstile";
import type { CaptchaVerifier, RateLimiter } from "./types";
import { createUpstashRateLimiter } from "./upstash";

// Chooses how protected actions are guarded, from server environment
// variables (names only are documented; values are never logged):
//
//   UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN   distributed rate limits
//   RATE_LIMIT_KEY_SECRET                              HMAC key for limit keys (≥ 32 chars)
//   NEXT_PUBLIC_TURNSTILE_SITE_KEY                     CAPTCHA widget (public; fixed at build time)
//   TURNSTILE_SECRET_KEY, TURNSTILE_ALLOWED_HOSTNAMES  CAPTCHA (comma-separated hostnames)
//   TURNSTILE_ALLOW_TEST_KEYS                          "true" only for local or CI testing (see below)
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
//                   configured, a partial configuration, or real keys without
//                   VERCEL=1 (no trusted visitor address). Every protected
//                   action then fails closed ("unavailable"). Logged once.
//
// Cloudflare's test keys always pass (or always fail), so they are never
// protection. They are refused unless ALL of these hold, whatever the platform:
//   - TURNSTILE_ALLOW_TEST_KEYS is exactly "true";
//   - the sitekey AND the secret are test keys (never one real, one test);
//   - every TURNSTILE_ALLOWED_HOSTNAMES entry, and the Supabase URL if one is
//     set, is this machine (localhost / 127.0.0.1);
//   - no Vercel system variable is present.
// The Vercel check is an extra, not the control: Vercel's variables can be
// hidden, and nothing here can prove where the app runs. These rules read
// server configuration only, never the request.

export type AbuseConfig =
  | { mode: "enforcing"; limiter: RateLimiter; captcha: CaptchaVerifier; keySecret: string; gate: GateKey | null; onVercel: boolean; testKeys: boolean }
  | { mode: "development"; limiter: RateLimiter; captcha: null; keySecret: string; gate: GateKey | null; onVercel: boolean }
  | { mode: "misconfigured"; problems: string[] };

const NAMES = [
  "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
  "UPSTASH_REDIS_REST_URL",
  "UPSTASH_REDIS_REST_TOKEN",
  "RATE_LIMIT_KEY_SECRET",
  "TURNSTILE_SECRET_KEY",
  "TURNSTILE_ALLOWED_HOSTNAMES",
] as const;

// Any of these means "deployed on Vercel". Absence proves nothing.
const VERCEL_VARIABLES = ["VERCEL", "VERCEL_ENV", "VERCEL_TARGET_ENV", "VERCEL_URL", "VERCEL_REGION", "VERCEL_DEPLOYMENT_ID"] as const;

const LOOPBACK = new Set(["localhost", "127.0.0.1"]);
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
// Cloudflare does not document a key format, so this only catches obvious
// mistakes: truncated values, spaces, quotes. Test keys pass it too.
const PLAUSIBLE_KEY = /^[A-Za-z0-9_-]{20,}$/;

function isLoopbackUrl(url: string): boolean {
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** NEXT_PUBLIC_* values as compiled into this build, which is what browsers use. */
export type BuiltPublicEnv = { siteKey?: string; supabaseUrl?: string };

export function buildAbuseConfig(
  env: Record<string, string | undefined>,
  fetchImpl: typeof fetch = fetch,
  built: BuiltPublicEnv = {},
): AbuseConfig {
  const runtimeSiteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || undefined;
  // The widget uses the sitekey from the build, so that is the one to check.
  const siteKey = built.siteKey?.trim() || runtimeSiteKey;
  const value = (name: string) => (name === "NEXT_PUBLIC_TURNSTILE_SITE_KEY" ? siteKey : env[name]?.trim() || undefined);
  const present = NAMES.filter((name) => value(name));
  const onVercel = env.VERCEL === "1";
  const onAnyVercel = VERCEL_VARIABLES.some((name) => env[name]?.trim());
  const gate = readGateKey(env);
  if (gate === "invalid") return { mode: "misconfigured", problems: ["SUBMISSION_GATE_KEY_ID/SUBMISSION_GATE_KEY invalid"] };

  if (present.length === 0) {
    if (env.NODE_ENV === "development" && !onAnyVercel) {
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
  if (siteKey && !PLAUSIBLE_KEY.test(siteKey)) problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY invalid");
  if (secret && !PLAUSIBLE_KEY.test(secret)) problems.push("TURNSTILE_SECRET_KEY invalid");
  if (siteKey && secret === siteKey) problems.push("TURNSTILE_SECRET_KEY is the sitekey");
  if (runtimeSiteKey && siteKey !== runtimeSiteKey) {
    problems.push("NEXT_PUBLIC_TURNSTILE_SITE_KEY differs between build and runtime (rebuild)");
  }

  const hostnames = (value("TURNSTILE_ALLOWED_HOSTNAMES") ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (value("TURNSTILE_ALLOWED_HOSTNAMES") && (hostnames.length === 0 || !hostnames.every((h) => HOSTNAME.test(h)))) {
    problems.push("TURNSTILE_ALLOWED_HOSTNAMES invalid (hostnames only, no scheme, port or wildcard)");
  }

  const testSiteKey = Boolean(siteKey && isTurnstileTestKey(siteKey));
  const testSecret = Boolean(secret && isTurnstileTestKey(secret));
  const testKeys = testSiteKey || testSecret;
  if (testKeys) {
    const supabaseUrls = [built.supabaseUrl, env.NEXT_PUBLIC_SUPABASE_URL].map((u) => u?.trim()).filter((u): u is string => Boolean(u));
    if (siteKey && secret && testSiteKey !== testSecret) problems.push("Turnstile sitekey and secret mix a test key with a real key");
    if (env.TURNSTILE_ALLOW_TEST_KEYS?.trim() !== "true") problems.push("Turnstile test keys need TURNSTILE_ALLOW_TEST_KEYS (local or CI only)");
    if (onAnyVercel) problems.push("Turnstile test keys on a Vercel deployment");
    if (!hostnames.every((h) => LOOPBACK.has(h))) problems.push("Turnstile test keys need TURNSTILE_ALLOWED_HOSTNAMES to be localhost only");
    if (!supabaseUrls.every(isLoopbackUrl)) problems.push("Turnstile test keys need a local NEXT_PUBLIC_SUPABASE_URL");
  }
  // Per-visitor limits need an address only Vercel's edge can vouch for. With
  // its system variables hidden, or on another host, every visitor would share
  // one allowance. Accepted test keys mean one local machine, where that is fine.
  if (!onVercel && !testKeys) {
    problems.push("VERCEL is not 1, so visitor addresses cannot be trusted (enable access to System Environment Variables in Vercel)");
  }
  if (problems.length > 0) return { mode: "misconfigured", problems };

  return {
    mode: "enforcing",
    limiter: createUpstashRateLimiter({ url: url!, token: value("UPSTASH_REDIS_REST_TOKEN")!, fetchImpl }),
    captcha: createTurnstileVerifier({ secret: secret!, allowedHostnames: hostnames, acceptTestResponses: testKeys, fetchImpl }),
    keySecret: keySecret!,
    gate,
    onVercel,
    testKeys,
  };
}

let cached: AbuseConfig | null = null;

export function getAbuseConfig(): AbuseConfig {
  if (cached) return cached;
  // Read literally (not via process.env[name]) so Next.js compiles in the
  // build-time values; `process.env` itself carries the runtime ones.
  cached = buildAbuseConfig(process.env, fetch, {
    siteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  });
  if (cached.mode === "development") {
    console.warn("Abuse protection: development mode (in-memory limiter, no CAPTCHA). Not distributed; never used in production builds.");
  } else if (cached.mode === "misconfigured") {
    // Names of variables only, never values.
    console.error("Abuse protection is not configured; protected actions are refused:", cached.problems.join("; "));
  } else if (cached.testKeys) {
    console.warn("Abuse protection: Cloudflare TEST keys in use (local or CI testing only). The CAPTCHA protects nothing.");
  }
  return cached;
}
