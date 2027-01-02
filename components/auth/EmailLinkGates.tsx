import { CONFIRM_LINK_TYPE, parseEmailLink, RECOVERY_LINK_TYPE } from "@/features/auth/emailLinks";
import AuthLinkProblem from "./AuthLinkProblem";
import ConfirmEmailForm from "./ConfirmEmailForm";
import ResetPasswordForm from "./ResetPasswordForm";

// Rendered when an emailed link is opened (GET). They only parse the URL and
// choose what to show; they never call Supabase, so opening a link (by a person
// or a mail scanner) cannot use up its one-time token. Verification happens
// only in the Server Actions after the visitor submits the form.

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export async function ConfirmEmailGate({ searchParams }: { searchParams: SearchParams }) {
  const tokenHash = parseEmailLink(await searchParams, CONFIRM_LINK_TYPE);
  return tokenHash ? <ConfirmEmailForm tokenHash={tokenHash} /> : <AuthLinkProblem kind="confirm" />;
}

export async function ResetPasswordGate({ searchParams }: { searchParams: SearchParams }) {
  const tokenHash = parseEmailLink(await searchParams, RECOVERY_LINK_TYPE);
  return tokenHash ? <ResetPasswordForm tokenHash={tokenHash} /> : <AuthLinkProblem kind="reset" />;
}
