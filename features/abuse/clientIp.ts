import { isIP } from "node:net";

// The visitor's IP, from headers only a trusted proxy can set.
//
// On Vercel, `x-vercel-forwarded-for` is set by Vercel's edge and stays
// reliable even if another proxy is put in front later; Vercel also
// overwrites a client-supplied `x-forwarded-for`, so that is the fallback.
// Anywhere else these headers can be forged by the client, so they are ignored
// and the address is "unknown". Values that are not a valid IP address are
// unknown too.
//
// "unknown" is one bucket shared by every visitor, so it is only acceptable on
// one machine (development, or isolated testing with test keys). config.ts
// refuses to enforce anywhere else without VERCEL=1, and guard.ts refuses a
// request on Vercel whose address is unknown.

export const UNKNOWN_IP = "unknown";

function firstValid(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim() ?? "";
  return isIP(first) ? first : null;
}

export function clientIp(headers: Headers, env: { onVercel: boolean }): string {
  if (!env.onVercel) return UNKNOWN_IP;
  // An invalid x-vercel-forwarded-for is not a reason to try a weaker header.
  return firstValid(headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for")) ?? UNKNOWN_IP;
}
