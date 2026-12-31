import { protectionMessage } from "@/features/abuse/messages";
import AuthNotice from "./AuthNotice";

// Visible notice for S1/S2 refusals ("too many attempts", "verification
// failed"). The form's own role="status" region announces the same text via
// protectionStatusText().

export function protectionStatusText(status: string): string | null {
  const message = protectionMessage(status);
  return message ? `${message.title} ${message.body}` : null;
}

export default function ProtectionNotice({ status, pending }: { status: string; pending: boolean }) {
  const message = pending ? null : protectionMessage(status);
  if (!message) return null;
  return (
    <AuthNotice tone="error" title={message.title}>
      {message.body}
    </AuthNotice>
  );
}
