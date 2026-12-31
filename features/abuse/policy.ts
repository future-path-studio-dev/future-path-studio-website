import type { ProtectedAction, RateLimitScope } from "./types";

// Proposed limits (docs/S1_S2_IMPLEMENTATION_PLAN.md §4.4). They need the
// client's agreement before launch; changing a number here is the whole change.
//
// Limits are counted before the CAPTCHA is verified, so anyone can use up an
// allowance with junk tokens. A limit keyed on the email alone therefore lets a
// stranger block that person:
//   - sign_in counts "ip_email" (this source on this email), not "email";
//   - password_reset_request keeps "email" on purpose, because it also stops
//     recovery-email floods (docs/PROVIDER_CONFIGURATION.md §5.3).
//
// captcha:
//   "supabase" — the token is forwarded to Supabase Auth, which verifies it
//                (CAPTCHA enabled in the dashboard). The app must not verify it
//                first: Turnstile tokens are single-use.
//   "app"      — the server verifies the token with Turnstile siteverify.
//   "none"     — the action is already bound to a single-use emailed token.

export type ActionPolicy = {
  limits: { scope: RateLimitScope; limit: number; windowSeconds: number }[];
  captcha: "supabase" | "app" | "none";
  /** Issue a database submission gate token when allowed. */
  gate: boolean;
};

const MINUTE = 60;
const HOUR = 60 * MINUTE;

export const ACTION_POLICIES: Readonly<Record<ProtectedAction, ActionPolicy>> = {
  sign_in: {
    limits: [
      { scope: "ip", limit: 10, windowSeconds: 15 * MINUTE },
      { scope: "ip_email", limit: 5, windowSeconds: 15 * MINUTE },
    ],
    captcha: "supabase",
    gate: false,
  },
  register: { limits: [{ scope: "ip", limit: 5, windowSeconds: HOUR }], captcha: "supabase", gate: false },
  password_reset_request: {
    limits: [
      { scope: "ip", limit: 5, windowSeconds: HOUR },
      { scope: "email", limit: 3, windowSeconds: HOUR },
    ],
    captcha: "supabase",
    gate: false,
  },
  password_reset: { limits: [{ scope: "ip", limit: 10, windowSeconds: 15 * MINUTE }], captcha: "none", gate: false },
  email_confirm: { limits: [{ scope: "ip", limit: 10, windowSeconds: 15 * MINUTE }], captcha: "none", gate: false },
  contact: { limits: [{ scope: "ip", limit: 5, windowSeconds: HOUR }], captcha: "app", gate: true },
  booking: { limits: [{ scope: "ip", limit: 5, windowSeconds: HOUR }], captcha: "app", gate: true },
  resource_enquiry: { limits: [{ scope: "user", limit: 10, windowSeconds: 24 * HOUR }], captcha: "app", gate: true },
};

/** Turnstile `action` names (≤ 32 characters, [A-Za-z0-9_-]); the widget must use the same value. */
export const CAPTCHA_ACTION_NAMES: Readonly<Record<ProtectedAction, string>> = {
  sign_in: "login",
  register: "register",
  password_reset_request: "reset",
  password_reset: "reset_submit",
  email_confirm: "confirm",
  contact: "contact",
  booking: "booking",
  resource_enquiry: "resource_enquiry",
};
