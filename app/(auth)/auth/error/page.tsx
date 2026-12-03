import type { Metadata } from "next";
import AuthLinkProblem from "@/components/auth/AuthLinkProblem";
import AuthShell from "@/components/auth/AuthShell";
import { loginPanel } from "@/features/auth/content";
import loginIllustration from "@/public/images/auth/login-illustration.png";

export const metadata: Metadata = {
  title: "Link Problem | The Future Path Studio",
  description: "The confirmation link could not be verified.",
  robots: { index: false },
};

// Where /auth/confirm sends visitors when an emailed link cannot be verified.
export default function AuthErrorPage() {
  return (
    <AuthShell
      panel={loginPanel}
      size="login"
      illustration={{ src: loginIllustration, alt: "Illustration of a team working together around a laptop and tablet", height: 300, top: "-53%" }}
    >
      <AuthLinkProblem kind="confirm" />
    </AuthShell>
  );
}
