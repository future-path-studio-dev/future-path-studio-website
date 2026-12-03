import type { Metadata } from "next";
import { Suspense } from "react";
import AuthLinkProblem from "@/components/auth/AuthLinkProblem";
import AuthShell from "@/components/auth/AuthShell";
import ResetPasswordForm from "@/components/auth/ResetPasswordForm";
import { loginPanel } from "@/features/auth/content";
import { parseEmailLink, RECOVERY_LINK_TYPE } from "@/features/auth/emailLinks";
import loginIllustration from "@/public/images/auth/login-illustration.png";

export const metadata: Metadata = {
  title: "Reset Password | The Future Path Studio",
  description: "Choose a new password for your The Future Path Studio account.",
  robots: { index: false },
  // The URL carries a one-time token; never send it to other sites.
  referrer: "no-referrer",
};

// Target of the "Reset Password" email: /reset-password?token_hash=…&type=recovery.
// Opening it only shows the form. The resetPassword Server Action verifies the
// token and sets the password in one request, so a signed-in session alone can
// never change the password here. Uses the Forgot Password layout (Figma 136:236).
export default function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  return (
    <AuthShell
      panel={loginPanel}
      size="login"
      illustration={{ src: loginIllustration, alt: "Illustration of a team working together around a laptop and tablet", height: 300, top: "-53%" }}
    >
      <Suspense fallback={<p className="text-base/[26px] text-muted">Checking your reset link…</p>}>
        <ResetPasswordGate searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function ResetPasswordGate({ searchParams }: { searchParams: PageProps<"/reset-password">["searchParams"] }) {
  const tokenHash = parseEmailLink(await searchParams, RECOVERY_LINK_TYPE);
  return tokenHash ? <ResetPasswordForm tokenHash={tokenHash} /> : <AuthLinkProblem kind="reset" />;
}
