// Visitor-facing text for S1/S2 refusals. Neither message says whether an
// account exists or which check failed beyond "verification" or "too many
// attempts". Not in Figma: needs design review (Shahim) before launch.

export const protectionMessages = {
  rate_limited: {
    title: "Too many attempts.",
    body: "Please wait a few minutes and try again.",
  },
  captcha_failed: {
    title: "Please complete the verification and try again.",
    body: "The security check was missing or has expired.",
  },
  protection_unavailable: {
    title: "We can't accept the form right now.",
    body: "Please try again shortly, or email us at hello@futurepathstudio.com.",
  },
} as const;

export type ProtectionStatus = keyof typeof protectionMessages;

export function protectionMessage(status: string): (typeof protectionMessages)[ProtectionStatus] | null {
  return status in protectionMessages ? protectionMessages[status as ProtectionStatus] : null;
}
