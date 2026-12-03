// Only same-site paths into the portal or the reset page are accepted as a
// post-confirmation destination, to prevent open redirects via ?next=.
const SAFE_NEXT = /^\/(client|admin|reset-password)(\/[A-Za-z0-9_-]+)*$/;

export function safeNext(value: string | null): string | null {
  return value && SAFE_NEXT.test(value) ? value : null;
}
