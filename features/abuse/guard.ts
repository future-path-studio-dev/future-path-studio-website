import "server-only";

import { headers as requestHeaders } from "next/headers";
import type { GateAction } from "@/features/submissions/gateToken";
import { createSubmissionPermit } from "@/features/submissions/permit";
import { clientIp, UNKNOWN_IP } from "./clientIp";
import { getAbuseConfig, type AbuseConfig } from "./config";
import { rateLimitKey, scopeIdentity } from "./keys";
import { ACTION_POLICIES } from "./policy";
import { readCaptchaToken } from "./turnstile";
import type { GuardResult, ProtectedAction } from "./types";

// One call per protected Server Action, after input validation and before any
// Supabase call or database write:
//
//   1. rate limits (every scope of the action; cheap, so floods of bad
//      CAPTCHA tokens are rejected first);
//   2. CAPTCHA: verified here ("app"), or passed on for Supabase to verify
//      ("supabase"). For "supabase" only the token's presence and shape are
//      checked here: a missing or malformed token is refused, but a well-formed
//      one proves nothing until Supabase verifies it. That needs CAPTCHA turned
//      on in the Supabase project (docs/PROVIDER_CONFIGURATION.md §4.1);
//   3. for public submissions, a single-use permit for the database gate. The
//      gate key is REQUIRED for them: without it the database (which enforces
//      the gate) would refuse the write anyway, so refuse here, clearly.
//
// Anything other than { status: "allowed" } means: do not call Supabase, do
// not write. "unavailable" (misconfiguration, provider timeout or outage) is
// never treated as allowed.

export type GuardInput = {
  email?: string;
  userId?: string;
  captchaToken?: unknown;
};

export async function guardAction(
  action: ProtectedAction,
  input: GuardInput,
  deps: { config?: AbuseConfig; headers?: Headers } = {},
): Promise<GuardResult> {
  const config = deps.config ?? getAbuseConfig();
  if (config.mode === "misconfigured") return { status: "unavailable" };

  const policy = ACTION_POLICIES[action];
  if (policy.gate && !config.gate) return { status: "unavailable" };
  const headerList = deps.headers ?? (await requestHeaders());
  const ip = clientIp(headerList, { onVercel: config.onVercel });
  if (config.onVercel && ip === UNKNOWN_IP) {
    // Vercel always sets the address. Without it every visitor would share one
    // allowance and could lock the others out, so refuse instead.
    console.error("Abuse protection: no trusted visitor address on this Vercel request; refused");
    return { status: "unavailable" };
  }

  for (const { scope, limit, windowSeconds } of policy.limits) {
    const identity = scopeIdentity(scope, { ip, email: input.email, userId: input.userId });
    // A missing email or user id is a programming error: refuse rather than skip the limit.
    if (!identity) return { status: "unavailable" };
    const result = await config.limiter.consume(rateLimitKey(config.keySecret, action, scope, identity), limit, windowSeconds);
    if (result.status === "limited") return { status: "rate_limited", retryAfterSeconds: result.retryAfterSeconds };
    if (result.status !== "allowed") return { status: "unavailable" };
  }

  let captchaToken: string | undefined;
  if (policy.captcha === "app" && config.captcha) {
    const result = await config.captcha.verify({ token: input.captchaToken, action, remoteIp: ip === UNKNOWN_IP ? null : ip });
    if (result.status === "rejected") return { status: "captcha_failed" };
    if (result.status !== "passed") return { status: "unavailable" };
  } else if (policy.captcha === "supabase") {
    const shape = readCaptchaToken(input.captchaToken);
    // Only local development mode (config.captcha === null) has no widget, so
    // only there may the token be absent.
    if (shape.status === "malformed" || (shape.status === "missing" && config.captcha)) return { status: "captcha_failed" };
    if (shape.status === "ok") captchaToken = shape.token;
  }

  const permit = policy.gate && config.gate ? createSubmissionPermit(config.gate, action as GateAction) : null;
  return { status: "allowed", captchaToken, permit };
}
