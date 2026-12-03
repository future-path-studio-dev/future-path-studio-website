"use server";

import { redirect } from "next/navigation";
import { getAuthProvider } from "./provider";
import type { ForgotResult, LoginResult, RegisterResult, ResetResult, SignOutResult } from "./types";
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
// shown to the user as a generic message.

export async function signIn(_previous: LoginResult, formData: FormData): Promise<LoginResult> {
  const values = readLogin(formData);
  const errors = validateLogin(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    const outcome = await provider.signIn({ email: values.email.trim(), password: values.password, remember: values.remember });
    if (outcome === "success") return { status: "success" };
    if (outcome === "email_not_confirmed") return { status: "unconfirmed" };
    return { status: "rejected" };
  } catch (error) {
    console.error("Sign-in failed", error);
    return { status: "error" };
  }
}

export async function register(_previous: RegisterResult, formData: FormData): Promise<RegisterResult> {
  const values = readRegister(formData);
  const errors = validateRegister(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    const outcome = await provider.register({
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email.trim(),
      password: values.password,
    });
    switch (outcome) {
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
    console.error("Registration failed", error);
    return { status: "error" };
  }
}

export async function requestPasswordReset(_previous: ForgotResult, formData: FormData): Promise<ForgotResult> {
  const values = readForgot(formData);
  const errors = validateForgot(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    await provider.requestPasswordReset({ email: values.email.trim() });
    return { status: "success" };
  } catch (error) {
    console.error("Password reset request failed", error);
    return { status: "error" };
  }
}

export async function resetPassword(_previous: ResetResult, formData: FormData): Promise<ResetResult> {
  const values = readReset(formData);
  const errors = validateReset(values);
  if (Object.keys(errors).length > 0) return { status: "invalid", errors };

  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    // The provider verifies the recovery session on the server before updating.
    const outcome = await provider.updatePassword({ password: values.password });
    switch (outcome) {
      case "success":
        return { status: "success" };
      case "no_session":
        return { status: "expired" };
      case "weak_password":
        return { status: "invalid", errors: { password: messages.passwordWeak } };
      case "same_password":
        return { status: "invalid", errors: { password: messages.passwordSame } };
    }
  } catch (error) {
    console.error("Password update failed", error);
    return { status: "error" };
  }
}

export async function signOut(): Promise<SignOutResult> {
  const provider = await getAuthProvider();
  if (!provider) return { status: "unavailable" };

  try {
    await provider.signOut();
  } catch (error) {
    console.error("Sign-out failed", error);
    return { status: "error" };
  }
  // redirect() throws, so it must stay outside the try/catch.
  redirect("/login");
}
