"use client";

import { useActionState } from "react";
import { confirmEmail } from "@/features/auth/authService";
import { unavailableMessage } from "@/features/auth/content";
import { idleResult, type ConfirmResult } from "@/features/auth/types";
import AuthLinkProblem from "./AuthLinkProblem";
import AuthNotice from "./AuthNotice";
import ProtectionNotice, { protectionStatusText } from "./ProtectionNotice";
import { primaryButtonClass } from "./styles";

// Not in Figma. Opening the emailed link only shows this button; the one-time
// token is used when the visitor presses it, so link scanners that open URLs
// cannot consume it. On success the action redirects to /auth/confirmed.
export default function ConfirmEmailForm({ tokenHash }: { tokenHash: string }) {
  const [result, formAction, pending] = useActionState<ConfirmResult, FormData>(confirmEmail, idleResult);

  if (!pending && result.status === "invalid_link") return <AuthLinkProblem kind="confirm" />;

  const status = pending
    ? "Confirming your email…"
    : protectionStatusText(result.status) !== null
      ? protectionStatusText(result.status)
    : result.status === "unavailable"
      ? `${unavailableMessage.title} ${unavailableMessage.body}`
      : result.status === "error"
        ? "Something went wrong. Please try again."
        : "";

  return (
    <>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">Confirm your email</h1>
      <p className="text-base/[26px] text-muted">
        Press the button below to confirm your email address and activate your account. You&apos;ll then log in with your password.
      </p>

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

      <form action={formAction} className="contents">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Confirming…" : "Confirm Email"}
        </button>
      </form>
    </>
  );
}
