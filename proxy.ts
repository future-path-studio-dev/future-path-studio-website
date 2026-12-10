import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

// Next.js 16 Proxy (formerly middleware). Refreshes Supabase session cookies
// and optimistically redirects unauthenticated visitors away from /client and
// /admin. It is not the security boundary: pages, Server Actions and data
// access functions verify the session and role again on the server.
//
// The matcher is scoped to the routes that read the session, so the public
// marketing pages stay fast. Server Actions are POSTs to the page that uses
// them, so the auth pages are included to cover the auth Server Actions.
// There can only be one proxy.ts; extend this matcher rather than adding another.
// Pages whose URL carries a one-time email token. The token must never leak to
// another site through the Referer header (the pages also set a referrer meta tag).
const TOKEN_PAGES = new Set(["/auth/confirm", "/reset-password"]);

export async function proxy(request: NextRequest) {
  const response = await updateSession(request);
  if (TOKEN_PAGES.has(request.nextUrl.pathname)) response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export const config = {
  matcher: [
    "/client/:path*",
    "/admin/:path*",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/auth/:path*",
  ],
};
