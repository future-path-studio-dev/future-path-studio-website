"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { signIn } from "@/features/auth/authService";
import { unconfirmedMessage, unavailableMessage } from "@/features/auth/content";
import { idleResult, type LoginResult } from "@/features/auth/types";
import { loginFields, validateLogin, validateLoginField, type LoginField, type LoginValues } from "@/features/auth/validation";
import AuthField from "./AuthField";
import AuthNotice from "./AuthNotice";
import ProtectionNotice, { protectionStatusText } from "./ProtectionNotice";
import TurnstileField from "@/components/security/TurnstileField";
import AuthSuccess from "./AuthSuccess";
import { primaryButtonClass } from "./styles";
import { useAuthForm } from "./useAuthForm";

// Figma Login form card: default 11:9, filled 136:84, error 136:141, success 136:200.
export default function LoginForm() {
  const [result, formAction, pending] = useActionState<LoginResult, FormData>(signIn, idleResult);
  const form = useAuthForm<LoginValues, LoginField, "unconfirmed">({
    initial: { email: "", password: "" },
    fields: loginFields,
    result,
    action: formAction,
    validate: validateLogin,
    validateField: validateLoginField,
  });
  const [googleNotice, setGoogleNotice] = useState(false);

  if (!pending && result.status === "success") {
    return (
      <AuthSuccess
        heading="Login successful."
        body="Welcome back! You have signed in to The Future Path Studio."
        action={{ label: "Continue", href: "/client" }}
      />
    );
  }

  const rejected = !pending && result.status === "rejected";
  const status = pending
    ? "Logging in…"
    : form.errorCount > 0
      ? `Please correct ${form.errorCount === 1 ? "1 error" : `${form.errorCount} errors`} in the form.`
      : protectionStatusText(result.status) !== null
        ? protectionStatusText(result.status)
      : result.status === "unavailable"
        ? `${unavailableMessage.title} ${unavailableMessage.body}`
        : result.status === "unconfirmed"
          ? `${unconfirmedMessage.title} ${unconfirmedMessage.body}`
          : rejected
            ? "Incorrect email or password. Please try again."
            : result.status === "error"
              ? "Something went wrong. Please try again."
              : googleNotice
                ? "Continue with Google is not available yet."
                : "";

  return (
    <>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">Login</h1>
      <p className="text-base/[26px] text-muted">Enter your account details to continue.</p>

      <p role="status" aria-live="polite" className="sr-only">
        {status}
      </p>
      {rejected ? <AuthNotice id="login-error" tone="error" title="Incorrect email or password. Please try again." /> : null}
      {!pending && result.status === "error" ? <AuthNotice tone="error" title="Something went wrong. Please try again." /> : null}
      {!pending && result.status === "unconfirmed" ? (
        <AuthNotice tone="info" title={unconfirmedMessage.title}>
          {unconfirmedMessage.body}
        </AuthNotice>
      ) : null}
      {!pending && result.status === "unavailable" ? (
        <AuthNotice tone="info" title={unavailableMessage.title}>
          {unavailableMessage.body}
        </AuthNotice>
      ) : null}

      <ProtectionNotice status={result.status} pending={pending} />

      <form action={formAction} onSubmit={form.onSubmit} noValidate className="contents">
        <AuthField
          id="login-email"
          name="email"
          type="email"
          label="Email address"
          placeholder="name@example.com"
          autoComplete="email"
          value={form.values.email}
          onChange={(event) => form.setValue("email", event.target.value)}
          error={form.errors.email}
          invalid={rejected}
          describedBy={rejected ? "login-error" : undefined}
          inputRef={form.register("email")}
          maxLength={254}
        />
        <AuthField
          id="login-password"
          name="password"
          type="password"
          label="Password"
          placeholder="••••••••"
          autoComplete="current-password"
          value={form.values.password}
          onChange={(event) => form.setValue("password", event.target.value)}
          error={form.errors.password}
          invalid={rejected}
          describedBy={rejected ? "login-error" : undefined}
          inputRef={form.register("password")}
        />

        {/* The Figma Login card also has "Remember me" in this row. It is hidden until
            it can control the session lifetime; Supabase sessions are currently
            persistent either way, so showing it would mislead people on shared
            devices. The link stays right-aligned in the same 28px row. */}
        <div className="flex min-h-7 w-full items-center justify-end">
          <Link href="/forgot-password" className="text-sm/[22px] font-semibold text-brand-secondary hover:underline">
            Forgot password?
          </Link>
        </div>

        <TurnstileField action="login" resetSignal={result} />

        <button type="submit" disabled={pending} className={primaryButtonClass}>
          {pending ? "Logging in…" : "Login"}
        </button>
      </form>

      {/* Figma divider 11:27 ("————   OR   ————", 12px medium): two 143px rules around "OR". */}
      <p className="flex w-full items-center gap-[11px] text-xs/[18px] font-medium text-muted">
        <span aria-hidden="true" className="h-px max-w-[143px] flex-1 bg-muted" />
        OR
        <span aria-hidden="true" className="h-px max-w-[143px] flex-1 bg-muted" />
      </p>

      {/* Figma note 228:198 lists "Continue with Google" as out of the prototype scope. */}
      <button
        type="button"
        onClick={() => setGoogleNotice(true)}
        aria-describedby={googleNotice ? "google-notice" : undefined}
        className="flex h-[54px] w-full shrink-0 items-center justify-center rounded-fps-medium border border-brand-secondary bg-surface px-6 text-base/6 font-semibold text-brand-secondary hover:bg-alternate"
      >
        Continue with Google
      </button>
      {googleNotice ? (
        <AuthNotice id="google-notice" tone="info" title="Continue with Google is not available yet.">
          Google sign-in has not been set up. For help, email hello@futurepathstudio.com.
        </AuthNotice>
      ) : null}

      <p className="w-full text-sm/[22px] whitespace-pre-wrap text-muted">
        {"New to The Future Path Studio?  "}
        <Link href="/register" className="underline-offset-2 hover:text-foreground hover:underline">
          Register
        </Link>
      </p>
    </>
  );
}
