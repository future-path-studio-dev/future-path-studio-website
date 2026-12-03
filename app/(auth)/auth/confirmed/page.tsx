import type { Metadata } from "next";
import AuthShell from "@/components/auth/AuthShell";
import AuthSuccess from "@/components/auth/AuthSuccess";
import { loginPanel } from "@/features/auth/content";
import loginIllustration from "@/public/images/auth/login-illustration.png";

export const metadata: Metadata = {
  title: "Email Confirmed | The Future Path Studio",
  robots: { index: false },
};

// Not in Figma. Shown after a successful confirmation. The visitor is not
// signed in by the confirmation link; they log in with their own password.
export default function EmailConfirmedPage() {
  return (
    <AuthShell
      panel={loginPanel}
      size="login"
      illustration={{ src: loginIllustration, alt: "Illustration of a team working together around a laptop and tablet", height: 300, top: "-53%" }}
    >
      <AuthSuccess
        heading="Email confirmed"
        body="Your email address has been confirmed. You can now log in to your account."
        action={{ label: "Continue to Login", href: "/login" }}
      />
    </AuthShell>
  );
}
