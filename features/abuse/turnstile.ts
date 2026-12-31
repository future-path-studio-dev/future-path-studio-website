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

/**
 * Cloudflare's published test sitekeys and test secrets (always pass / always
 * fail / interactive / "spent"): "1x", "2x" or "3x" and a long run of zeros.
 * Real keys start with "0x". Deliberately broader than the published list, so
 * a mistyped test key, or a test secret pasted as the sitekey, counts as one.
 */
export function isTurnstileTestKey(key: string): boolean {
  return /^[1-9]x0{10}/i.test(key);
}

export type CaptchaTokenShape = { status: "ok"; token: string } | { status: "missing" | "malformed" };

/**
 * Checks only the shape of a posted token: present, at most 2048 characters,
 * printable ASCII without spaces. A well-formed token is NOT proof that the
 * CAPTCHA was solved; only siteverify (called here, or by Supabase) decides that.
 */
export function readCaptchaToken(value: unknown): CaptchaTokenShape {
  if (value === undefined || value === null || value === "") return { status: "missing" };
  if (typeof value !== "string" || value.length > MAX_TOKEN_LENGTH || !/^[\x21-\x7e]+$/.test(value)) return { status: "malformed" };
  return { status: "ok", token: value };
}

type Options = {
  secret: string;
  /** Hostnames the widget may be served on, e.g. ["futurepathstudio.com"]. */
  allowedHostnames: readonly string[];
  /**
   * Accept Cloudflare's test response (hostname "example.com", no action).
   * Set only by config.ts, once the test-key rules there are met; never
   * inferred from the secret, so a test secret alone cannot pass.
   */
  acceptTestResponses?: boolean;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

type SiteverifyResponse = {
  success?: unknown;
  hostname?: unknown;
  action?: unknown;
  "error-codes"?: unknown;
};

export function createTurnstileVerifier({ secret, allowedHostnames, acceptTestResponses = false, timeoutMs = 3000, fetchImpl = fetch }: Options): CaptchaVerifier {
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
    async verify({ token: posted, action, remoteIp }): Promise<CaptchaResult> {
      const shape = readCaptchaToken(posted);
      if (shape.status !== "ok") return { status: "rejected", reason: shape.status };
      const { token } = shape;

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

      // Test secrets answer with hostname "example.com" and no action.
      if (acceptTestResponses) return { status: "passed" };
      if (result.action !== CAPTCHA_ACTION_NAMES[action]) return { status: "rejected", reason: "action_mismatch" };
      if (typeof result.hostname !== "string" || !allowedHostnames.includes(result.hostname.toLowerCase())) {
        return { status: "rejected", reason: "hostname_mismatch" };
      }
      return { status: "passed" };
    },
  };
}
