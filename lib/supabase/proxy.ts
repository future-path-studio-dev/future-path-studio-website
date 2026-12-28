import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseConfig } from "./config";
import { sessionCookieOptions } from "./cookies";
import { errorSummary } from "@/lib/errorSummary";

// Paths that require a signed-in user. The proxy check is only an optimistic
// redirect for a fast response. Every protected page, Server Action and data
// function verifies the session again through features/auth/session.ts.
const PROTECTED_PREFIXES = ["/client", "/admin"] as const;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

// Refreshes the Supabase session cookies (when the access token is near expiry)
// and redirects unauthenticated requests away from protected paths.
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const config = getSupabaseConfig();
  const protectedPath = isProtectedPath(request.nextUrl.pathname);

  if (!config) {
    // Fail closed: without Supabase nobody can be authenticated.
    return protectedPath ? redirectToLogin(request) : NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(config.url, config.publishableKey, {
    // Refreshed session cookies keep the same HttpOnly options (S3); see ./cookies.ts.
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        // Responses that set auth cookies must never be cached by a CDN.
        for (const [key, value] of Object.entries(headers ?? {})) response.headers.set(key, value);
      },
    },
  });

  // Do not run code between createServerClient and getClaims(). getClaims()
  // verifies the JWT signature and expiry and refreshes an expiring session.
  let authenticated = false;
  try {
    const { data, error } = await supabase.auth.getClaims();
    authenticated = !error && Boolean(data?.claims?.sub);
  } catch (error) {
    console.error("Session refresh failed", errorSummary(error));
  }

  if (protectedPath && !authenticated) {
    const redirect = redirectToLogin(request);
    // Keep any cookie changes (for example, cleared expired tokens).
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}

function redirectToLogin(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  const response = NextResponse.redirect(url);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
