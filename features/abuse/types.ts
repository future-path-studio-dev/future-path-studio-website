import type { SubmissionPermit } from "@/features/submissions/permit";

// Provider-independent contracts for S1 (CAPTCHA) and S2 (distributed rate
// limiting). Real providers (Turnstile, Upstash) and test fakes implement the
// same interfaces, so every Server Action can be tested without a network.
//
// Every "unavailable" result means "fail closed": the protected action is
// refused and the visitor is told so. Nothing here ever turns a provider
// failure into "allowed".

export type ProtectedAction =
  | "sign_in"
  | "register"
  | "password_reset_request"
  | "password_reset"
  | "email_confirm"
  | "contact"
  | "booking"
  | "resource_enquiry";

/** "ip_email" counts one source's attempts on one email, so other sources cannot use up its allowance. */
export type RateLimitScope = "ip" | "email" | "ip_email" | "user";

export type RateLimitResult =
  | { status: "allowed" }
  | { status: "limited"; retryAfterSeconds: number }
  | { status: "unavailable" };

export interface RateLimiter {
  /** Count one attempt against `key` in a window of `windowSeconds`; at most `limit` attempts are allowed. */
  consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult>;
}

export type CaptchaRejection =
  | "missing"
  | "malformed"
  | "invalid"
  | "expired_or_spent"
  | "action_mismatch"
  | "hostname_mismatch";

export type CaptchaResult =
  | { status: "passed" }
  | { status: "rejected"; reason: CaptchaRejection }
  | { status: "unavailable" };

export interface CaptchaVerifier {
  verify(input: { token: unknown; action: ProtectedAction; remoteIp: string | null }): Promise<CaptchaResult>;
}

export type GuardResult =
  | {
      status: "allowed";
      /** Token to forward to Supabase Auth, which verifies it. Always set for those actions when enforcing. */
      captchaToken?: string;
      /**
       * Public submissions (contact, booking, resource enquiry): a single-use
       * permit that features/submissions/gatedWrites.ts turns into a database
       * gate token bound to the identity and values. null for auth actions.
       */
      permit: SubmissionPermit | null;
    }
  | { status: "rate_limited"; retryAfterSeconds: number }
  | { status: "captcha_failed" }
  | { status: "unavailable" };

/** Form field the Turnstile widget posts its token in. */
export const CAPTCHA_FIELD = "cf-turnstile-response";
