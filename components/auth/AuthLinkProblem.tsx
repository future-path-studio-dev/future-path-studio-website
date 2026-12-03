import Link from "next/link";
import { primaryButtonClass } from "./styles";

// Not in Figma. Shown inside the auth card when an emailed link cannot be used:
// "reset" for a missing or expired recovery session on /reset-password,
// "confirm" for a failed email confirmation (/auth/error).
const copy = {
  reset: {
    heading: "Reset link expired",
    body: "This password reset link is invalid, has expired or has already been used. Request a new link to continue.",
    action: { label: "Request a New Link", href: "/forgot-password" },
  },
  confirm: {
    heading: "Link invalid or expired",
    body: "We couldn't verify this link. It may have expired or already been used. Try logging in, or request a new password reset link.",
    action: { label: "Go to Login", href: "/login" },
  },
} as const;

export default function AuthLinkProblem({ kind }: { kind: keyof typeof copy }) {
  const { heading, body, action } = copy[kind];
  return (
    <>
      <h1 className="text-[32px]/[40px] font-bold text-foreground min-[600px]:text-[40px]/[48px]">{heading}</h1>
      <p className="text-base/[26px] text-muted">{body}</p>
      <Link href={action.href} className={primaryButtonClass}>
        {action.label}
      </Link>
      {kind === "confirm" ? (
        <Link href="/forgot-password" className="text-sm/[22px] font-semibold text-brand-secondary hover:underline">
          Forgot password?
        </Link>
      ) : (
        <Link href="/login" className="text-sm/[22px] font-semibold whitespace-pre-wrap text-brand-secondary hover:underline">
          {"←  Back to Login"}
        </Link>
      )}
    </>
  );
}
