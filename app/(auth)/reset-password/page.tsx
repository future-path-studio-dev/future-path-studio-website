import type { Metadata } from "next";
import { Suspense } from "react";
import AuthLinkProblem from "@/components/auth/AuthLinkProblem";
import AuthShell from "@/components/auth/AuthShell";
import ResetPasswordForm from "@/components/auth/ResetPasswordForm";
import { loginPanel } from "@/features/auth/content";
import { getCurrentUser } from "@/features/auth/session";
import loginIllustration from "@/public/images/auth/login-illustration.png";

export const metadata: Metadata = {
  title: "Reset Password | The Future Path Studio",
  description: "Choose a new password for your The Future Path Studio account.",
  robots: { index: false },
};

// Reached from the password reset email via /auth/confirm, which signs the user
// in with a recovery session. Uses the Forgot Password layout (Figma 136:236).
export default function ResetPasswordPage() {
  return (
    <AuthShell
      panel={loginPanel}
      size="login"
      illustration={{ src: loginIllustration, alt: "Illustration of a team working together around a laptop and tablet", height: 300, top: "-53%" }}
    >
      <Suspense fallback={<p className="text-base/[26px] text-muted">Checking your reset link…</p>}>
        <ResetPasswordGate />
      </Suspense>
    </AuthShell>
  );
}

// Reads the session, so it streams in behind the Suspense boundary. The
// resetPassword Server Action verifies the session again before updating.
async function ResetPasswordGate() {
  const user = await getCurrentUser();
  return user ? <ResetPasswordForm /> : <AuthLinkProblem kind="reset" />;
}
