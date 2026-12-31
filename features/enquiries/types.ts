import type { EnquiryErrors, EnquiryValues } from "./validation";

export type EnquiryResult =
  | { status: "idle" }
  | { status: "invalid"; errors: EnquiryErrors; values: EnquiryValues }
  | { status: "unavailable"; values: EnquiryValues }
  | { status: "error"; values: EnquiryValues }
  /** Too many submissions from this connection (S2). */
  | { status: "rate_limited"; values: EnquiryValues }
  /** The CAPTCHA was missing, expired or rejected (S1). */
  | { status: "captcha_failed"; values: EnquiryValues }
  /** Abuse protection could not be checked (provider outage or not configured): nothing was saved. */
  | { status: "protection_unavailable"; values: EnquiryValues }
  | { status: "success" };

export const initialEnquiryResult: EnquiryResult = { status: "idle" };
