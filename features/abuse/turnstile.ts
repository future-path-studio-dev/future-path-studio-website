import { randomUUID } from "node:crypto";
import { errorSummary } from "@/lib/errorSummary";
import { CAPTCHA_ACTION_NAMES } from "./policy";
import type { CaptchaResult, CaptchaVerifier } from "./types";

// Cloudflare Turnstile server-side validation (siteverify), checked against
// the official docs on 28 December 2026:
//   - tokens are at most 2048 characters, valid for 300 s, single use;
//   - reuse detection is eventually consistent, so S2 stays necessary;
//   - "internal-error" may be retried; the same idempotency_key makes the
//     retry safe.
// Fails closed: a timeout, network error, 5xx or a secret problem is
// "unavailable", never "passed". The token is never logged.

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_TOKEN_LENGTH = 2048;

/** Cloudflare's published test secrets (always pass / always fail / always "spent"). */
export function isTurnstileTestSecret(secret: string): boolean {
  return /^[123]x0{31}AA$/.test(secret);
}

/** Cloudflare's documented dummy sitekeys (always pass / always fail / interactive). */
export function isTurnstileTestSiteKey(siteKey: string): boolean {
  return /^[123]x0{20}[A-F]{2}$/.test(siteKey);
}

type Options = {
  secret: string;
  /** Hostnames the widget may be served on, e.g. ["futurepathstudio.com"]. */
  allowedHostnames: readonly string[];
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

type SiteverifyResponse = {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  "error-codes"?: unknown;
};

export function createTurnstileVerifier({ secret, allowedHostnames, timeoutMs = 3000, fetchImpl = fetch }: Options): CaptchaVerifier {
  const testSecret = isTurnstileTestSecret(secret);

  async function call(token: string, remoteIp: string | null, idempotencyKey: string): Promise<SiteverifyResponse | null> {
    try {
      const response = await fetchImpl(SITEVERIFY, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret, response: token, idempotency_key: idempotencyKey, ...(remoteIp ? { remoteip: remoteIp } : {}) }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
      if (!response.ok) {
        console.error("Turnstile siteverify failed", `status=${response.status}`);
        return null;
      }
      return (await response.json()) as SiteverifyResponse;
    } catch (error) {
      console.error("Turnstile siteverify failed", errorSummary(error));
      return null;
    }
  }

  return {
    async verify({ token, action, remoteIp }): Promise<CaptchaResult> {
      if (token === undefined || token === null || token === "") return { status: "rejected", reason: "missing" };
      if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return { status: "rejected", reason: "malformed" };

      const idempotencyKey = randomUUID();
      let result = await call(token, remoteIp, idempotencyKey);
      const codes = (r: SiteverifyResponse | null) =>
        Array.isArray(r?.["error-codes"]) ? (r["error-codes"] as unknown[]).filter((c): c is string => typeof c === "string") : [];
      if (result && result.success !== true && codes(result).includes("internal-error")) {
        result = await call(token, remoteIp, idempotencyKey);
      }
      if (!result) return { status: "unavailable" };

      if (result.success !== true) {
        const errorCodes = codes(result);
        if (errorCodes.some((c) => c === "missing-input-secret" || c === "invalid-input-secret" || c === "bad-request" || c === "internal-error")) {
          // Our configuration or Cloudflare is at fault, not the visitor.
          console.error("Turnstile siteverify rejected the request", errorCodes.join(",").slice(0, 120));
          return { status: "unavailable" };
        }
        if (errorCodes.includes("timeout-or-duplicate")) return { status: "rejected", reason: "expired_or_spent" };
        return { status: "rejected", reason: "invalid" };
      }

      // Test secrets answer with hostname "example.com" and no action; accept
      // that only when a test secret is configured (never in production).
      if (testSecret) return { status: "passed" };
      if (result.action !== CAPTCHA_ACTION_NAMES[action]) return { status: "rejected", reason: "action_mismatch" };
      if (typeof result.hostname !== "string" || !allowedHostnames.includes(result.hostname.toLowerCase())) {
        return { status: "rejected", reason: "hostname_mismatch" };
      }
      return { status: "passed" };
    },
  };
}
