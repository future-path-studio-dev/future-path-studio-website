"use client";

import { useActionState } from "react";
import { signOut } from "@/features/auth/authService";
import { idleResult, type SignOutResult } from "@/features/auth/types";
import AuthNotice from "./AuthNotice";

// Ends the session through the signOut Server Action, which clears the cookies
// and redirects to /login. It works without JavaScript because it is a plain form.
export default function SignOutButton() {
  const [result, formAction, pending] = useActionState<SignOutResult, FormData>(signOut, idleResult);

  return (
    <form action={formAction} className="flex flex-col items-start gap-3">
      <button
        type="submit"
        disabled={pending}
        className="flex h-[48px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-brand-secondary bg-surface px-6 text-base/6 font-semibold text-brand-secondary hover:bg-alternate disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Logging out…" : "Log out"}
      </button>
      <p role="status" aria-live="polite" className="sr-only">
        {pending ? "Logging out…" : result.status === "error" ? "Logout failed. Please try again." : ""}
      </p>
      {result.status === "error" ? <AuthNotice tone="error" title="Logout failed. Please try again." /> : null}
    </form>
  );
}
