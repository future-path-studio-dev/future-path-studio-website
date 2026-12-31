"use server";

import { guardAction } from "@/features/abuse/guard";
import { CAPTCHA_FIELD } from "@/features/abuse/types";
import { errorSummary } from "@/lib/errorSummary";
import { getEnquiryStore } from "./store";
import type { EnquiryResult } from "./types";
import { readEnquiry, trimEnquiry, validateEnquiry } from "./validation";

// Server Action behind the Contact form. It re-validates every field (the
// browser checks are only for convenience) and only reports success after the
// enquiry store has actually saved the message.
export async function submitEnquiry(
  _previous: EnquiryResult,
  formData: FormData,
): Promise<EnquiryResult> {
  const values = readEnquiry(formData);
  const errors = validateEnquiry(values);
  if (Object.keys(errors).length > 0) {
    return { status: "invalid", errors, values };
  }

  const store = getEnquiryStore();
  if (!store) {
    return { status: "unavailable", values };
  }

  // S1/S2: rate limit and CAPTCHA before anything is written. The visitor's
  // input is kept on every refusal so nothing has to be typed again.
  const guard = await guardAction("contact", { captchaToken: formData.get(CAPTCHA_FIELD) });
  if (guard.status === "rate_limited" || guard.status === "captcha_failed") {
    return { status: guard.status, values };
  }
  if (guard.status !== "allowed" || !guard.permit) {
    return { status: "protection_unavailable", values };
  }

  try {
    await store.save({ ...trimEnquiry(values), source: "contact-page" }, guard.permit);
  } catch (error) {
    console.error("Failed to save contact enquiry", errorSummary(error));
    return { status: "error", values };
  }

  return { status: "success" };
}
