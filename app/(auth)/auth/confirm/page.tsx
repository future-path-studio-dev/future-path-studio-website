import type { Metadata } from "next";
import { Suspense } from "react";
import AuthLinkProblem from "@/components/auth/AuthLinkProblem";
import AuthShell from "@/components/auth/AuthShell";
import ConfirmEmailForm from "@/components/auth/ConfirmEmailForm";
import { registerPanel } from "@/features/auth/content";
import { CONFIRM_LINK_TYPE, parseEmailLink } from "@/features/auth/emailLinks";
import registerIllustration from "@/public/images/auth/register-illustration.png";

export const metadata: Metadata = {
  title: "Confirm Email | The Future Path Studio",
  description: "Confirm your email address to activate your account.",
  robots: { index: false },
  // The URL carries a one-time token; never send it to other sites.
  referrer: "no-referrer",
};

// Target of the "Confirm signup" email: /auth/confirm?token_hash=…&type=email.
// Opening it (GET) changes nothing; the token is verified only when the visitor
// presses the button (a Server Action POST).
export default function ConfirmEmailPage({ searchParams }: PageProps<"/auth/confirm">) {
  return (
    <AuthShell
      panel={registerPanel}
      size="login"
      illustration={{ src: registerIllustration, alt: "Laptop, notebook and signpost illustration representing guidance for training organisations", height: 340, top: "-52.647%" }}
    >
      <Suspense fallback={<p className="text-base/[26px] text-muted">Checking your link…</p>}>
        <ConfirmEmailGate searchParams={searchParams} />
      </Suspense>
    </AuthShell>
  );
}

async function ConfirmEmailGate({ searchParams }: { searchParams: PageProps<"/auth/confirm">["searchParams"] }) {
  const tokenHash = parseEmailLink(await searchParams, CONFIRM_LINK_TYPE);
  return tokenHash ? <ConfirmEmailForm tokenHash={tokenHash} /> : <AuthLinkProblem kind="confirm" />;
}
