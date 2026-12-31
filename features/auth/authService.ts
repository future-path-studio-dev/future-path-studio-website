"use server";

import { redirect } from "next/navigation";
import { guardAction } from "@/features/abuse/guard";
import { CAPTCHA_FIELD, type GuardResult } from "@/features/abuse/types";
import { errorSummary } from "@/lib/errorSummary";
import { getAuthProvider } from "./provider";
import { readTokenHash } from "./emailLinks";
import type { ConfirmResult, ForgotResult, LoginResult, RegisterResult, ResetResult, SignOutResult } from "./types";
import {
  messages,
  readForgot,
  readLogin,
  readRegister,
  readReset,
  validateForgot,
  validateLogin,
  validateRegister,
  validateReset,
} from "./validation";

// Server Actions behind the auth forms. Each one re-validates the input
// (browser checks are only a convenience) and reports success only when the
// authentication provider confirms it. Errors are logged on the server and
// shown to the user as a generic message. Logs carry the error name, code and
// status only (lib/errorSummary.ts), never messages, emails or tokens.
//
// Abuse protection (S1/S2, features/abuse): after validation and before any
// Supabase call, guardAction() applies the per-IP / per-email rate limits and
// takes the CAPTCHA token, which Supabase Auth verifies. If the guard does not
// allow the attempt, Supabase is never called.

type Refused = { status: "rate_limited" } | { status: "captcha_failed" } | { status: "error" };

/** What the visitor sees when the guard refuses. A protection outage looks like any other failure. */
function refused(guard: Exclude<GuardResult, { status: "allowed" }>): Refused {
  if (guard.status === "rate_limited") return { status: "rate_limited" };
  if (guard.status === "captcha_failed") return { status: "captcha_failed" };
  return { status: "error" };
}

export async function signIn(_previous: LoginResult, formData: FormData): Promise<LoginResult> {
  const values = readLogin(formData);
  const errors = validateLogin(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  const email = values.email.trim();
  const guard = await guardAction("sign_in", { email, captchaToken: formData.get(CAPTCHA_FIELD) });
  if (guard.status !== "allowed") return refused(guard);

  try {
    const outcome = await provider.signIn({ email, password: values.password, captchaToken: guard.captchaToken });
    if (outcome === "success") return { status: "success" };
    if (outcome === "email_not_confirmed") return { status: "unconfirmed" };
    if (outcome === "captcha_failed" || outcome === "rate_limited") return { status: outcome };
    return { status: "rejected" };
  } catch (error) {
    console.error("Sign-in failed", errorSummary(error));
    return { status: "error" };
  }
}

export async function register(_previous: RegisterResult, formData: FormData): Promise<RegisterResult> {
  const values = readRegister(formData);
  const errors = validateRegister(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  const guard = await guardAction("register", { captchaToken: formData.get(CAPTCHA_FIELD) });
  if (guard.status !== "allowed") return refused(guard);

  try {
    const outcome = await provider.register({
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email.trim(),
      password: values.password,
      captchaToken: guard.captchaToken,
    });
    switch (outcome) {
      case "captcha_failed":
      case "rate_limited":
        return { status: outcome };
      case "confirmation_required":
        return { status: "confirmation_required" };
      case "account_created":
        return { status: "success" };
      case "weak_password":
        return { status: "invalid", errors: { password: messages.passwordWeak } };
      case "email_in_use":
        return { status: "rejected" };
    }
  } catch (error) {
    console.error("Registration failed", errorSummary(error));
    return { status: "error" };
  }
}

export async function requestPasswordReset(_previous: ForgotResult, formData: FormData): Promise<ForgotResult> {
  const values = readForgot(formData);
  const errors = validateForgot(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  // The limits count attempts whether or not the address has an account, so
  // "too many attempts" reveals nothing about which accounts exist.
  const email = values.email.trim();
  const guard = await guardAction("password_reset_request", { email, captchaToken: formData.get(CAPTCHA_FIELD) });
  if (guard.status !== "allowed") return refused(guard);

  try {
    const outcome = await provider.requestPasswordReset({ email, captchaToken: guard.captchaToken });
    if (outcome !== "sent") return { status: outcome };
    return { status: "success" };
  } catch (error) {
    console.error("Password reset request failed", errorSummary(error));
    return { status: "error" };
  }
}

// Step 2 of the emailed confirmation link: runs only when the visitor presses
// "Confirm email", so mail scanners that merely open the link cannot use the
// one-time token. The visitor is not signed in afterwards.
export async function confirmEmail(_previous: ConfirmResult, formData: FormData): Promise<ConfirmResult> {
  const tokenHash = readTokenHash(formData);
  if (!tokenHash) return { status: "invalid_link" };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  const guard = await guardAction("email_confirm", {});
  if (guard.status === "rate_limited") return { status: "rate_limited" };
  if (guard.status !== "allowed") return { status: "error" };

  let outcome;
  try {
    outcome = await provider.confirmEmail({ tokenHash });
  } catch (error) {
    console.error("Email confirmation failed", errorSummary(error));
    return { status: "error" };
  }
  if (outcome === "invalid_link") return { status: "invalid_link" };
  // redirect() throws, so it must stay outside the try/catch.
  redirect("/auth/confirmed");
}

// Sets a new password from an emailed recovery link. The link's token is
// verified in this same request, so being signed in is never enough to change
// a password, and no recovery session is kept between page load and submit.
export async function resetPassword(_previous: ResetResult, formData: FormData): Promise<ResetResult> {
  const values = readReset(formData);
  const errors = validateReset(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const tokenHash = readTokenHash(formData);
  if (!tokenHash) return { status: "expired" };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  const guard = await guardAction("password_reset", {});
  if (guard.status !== "allowed") return refused(guard);

  try {
    const outcome = await provider.resetPassword({ tokenHash, password: values.password });
    switch (outcome) {
      case "success":
        return { status: "success" };
      case "success_sessions_not_revoked":
        return { status: "success_sessions_active" };
      case "password_rejected":
        return { status: "password_rejected" };
      case "invalid_link":
      case "reauthentication_needed":
        return { status: "expired" };
    }
  } catch (error) {
    console.error("Password reset failed", errorSummary(error));
    return { status: "error" };
  }
}

export async function signOut(): Promise<SignOutResult> {
  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    await provider.signOut();
  } catch (error) {
    console.error("Sign-out failed", errorSummary(error));
    return { status: "error" };
  }
  // redirect() throws, so it must stay outside the try/catch.
  redirect("/login");
}
