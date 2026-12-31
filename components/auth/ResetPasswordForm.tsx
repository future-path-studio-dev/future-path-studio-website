"use client";

import Link from "next/link";
import { useActionState, type ChangeEvent } from "react";
import { resetPassword } from "@/features/auth/authService";
import { unavailableMessage } from "@/features/auth/content";
import { idleResult, type ResetResult } from "@/features/auth/types";
import { resetFields, validateReset, validateResetField, type ResetField, type ResetValues } from "@/features/auth/validation";
import AuthField from "./AuthField";
import AuthLinkProblem from "./AuthLinkProblem";
import AuthNotice from "./AuthNotice";
import ProtectionNotice, { protectionStatusText } from "./ProtectionNotice";
import AuthSuccess from "./AuthSuccess";
import { primaryButtonClass } from "./styles";
import { useAuthForm } from "./useAuthForm";

// Not in Figma. Reset Password follows the Forgot Password frame 136:236 and
// reuses the Register password rules and messages. The emailed token travels in
// a hidden field and is verified by the Server Action together with the change.
export default function ResetPasswordForm({ tokenHash }: { tokenHash: string }) {
  const [result, formAction, pending] = useActionState<ResetResult, FormData>(resetPassword, idleResult);
  const form = useAuthForm<ResetValues, ResetField, "expired" | "password_rejected" | "success_sessions_active">({
    initial: { password: "", confirmPassword: "" },
    fields: resetFields,
    result,
    action: formAction,
    validate: validateReset,
    validateField: validateResetField,
    dependents: { password: ["confirmPassword"] },
  });

  if (!pending && result.status === "success") {
    return (
      <AuthSuccess
        heading="Password updated"
        body="Your password has been changed. Log in with your new password. Other devices are being signed out; on some this can take up to an hour."
        action={{ label: "Continue to Login", href: "/login" }}
      />
    );
  }

  if (!pending && result.status === "success_sessions_active") {
    return (
      <AuthSuccess
        heading="Password updated"
        body="Your password has been changed, but we couldn't sign out your other devices automatically. If you think someone else has access to your account, email hello@futurepathstudio.com."
        action={{ label: "Continue to Login", href: "/login" }}
      />
    );
  }

  if (!pending && result.status === "expired") return <AuthLinkProblem kind="reset" />;
  if (!pending && result.status === "password_rejected") return <AuthLinkProblem kind="passwordRejected" />;

  const status = pending
    ? "Updating password…"
    : form.errorCount > 0
      ? `Please correct ${form.errorCount === 1 ? "1 error" : `${form.errorCount} errors`} in the form.`
      : protectionStatusText(result.status) !== null
        ? protectionStatusText(result.status)
      : result.status === "unavailable"
        ? `${unavailableMessage.title} ${unavailableMessage.body}`
        : result.status === "error"
          ? "Something went wrong. Please try again."
          : "";

  const field = (name: ResetField) => ({
    value: form.values[name],
    onChange: (event: ChangeEvent<HTMLInputElement>) => form.setValue(name, event.target.value),
    error: form.errors[name],
    inputRef: form.register(name),
  });

  return (
    <>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">Reset password</h1>
      <p className="text-base/[26px] text-muted">Choose a new password for your account.</p>

      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {!pending && result.status === "error" ? <AuthNotice tone="error" title="Something went wrong. Please try again." /> : null}
      {!pending && result.status === "unavailable" ? (
        <AuthNotice tone="info" title={unavailableMessage.title}>
          {unavailableMessage.body}
        </AuthNotice>
      ) : null}

      <ProtectionNotice status={result.status} pending={pending} />

      <form action={formAction} onSubmit={form.onSubmit} noValidate className="contents">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <AuthField id="reset-password" name="password" type="password" label="New password" placeholder="Create a password" autoComplete="new-password" describedBy="reset-password-hint" {...field("password")} />
        <p id="reset-password-hint" className="sr-only">
          Use at least 8 characters.
        </p>
        <AuthField id="reset-confirm-password" name="confirmPassword" type="password" label="Confirm new password" placeholder="Re-enter your password" autoComplete="new-password" {...field("confirmPassword")} />
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Updating…" : "Update Password"}
        </button>
      </form>

      <Link href="/login" className="text-sm/[22px] font-semibold whitespace-pre-wrap text-brand-secondary hover:underline">
        {"←  Back to Login"}
      </Link>
    </>
  );
}
