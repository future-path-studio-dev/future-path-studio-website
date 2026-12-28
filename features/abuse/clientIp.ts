import { isIP } from "node:net";

// The visitor's IP, from headers only a trusted proxy can set.
//
// On Vercel, `x-vercel-forwarded-for` is set by Vercel's edge and stays
// reliable even if another proxy is put in front later; Vercel also
// overwrites a client-supplied `x-forwarded-for`, so that is the fallback.
// Anywhere else these headers can be forged by the client, so they are not
// trusted and every request shares one "unknown" bucket (stricter, never
// looser). Values that are not a valid IP address are treated as unknown.

export const UNKNOWN_IP = "unknown";

function firstValid(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim() ?? "";
  return isIP(first) ? first : null;
}

export function clientIp(headers: Headers, env: { onVercel: boolean }): string {
  if (!env.onVercel) return UNKNOWN_IP;
  return firstValid(headers.get("x-vercel-forwarded-for")) ?? firstValid(headers.get("x-forwarded-for")) ?? UNKNOWN_IP;
}
