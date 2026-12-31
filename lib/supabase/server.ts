import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabaseConfig } from "./config";
import { sessionCookieOptions } from "./cookies";

// Supabase client for Server Components, Server Actions and Route Handlers.
// Create a new client per request; never share one across requests.
//
// Returns null when Supabase is not configured, so callers fail closed.
export async function createSupabaseServerClient(): Promise<SupabaseClient | null> {
  // Read the cookies before the config check so callers are always rendered at
  // request time and never prerendered with a build-time auth result.
  const cookieStore = await cookies();
  const config = getSupabaseConfig();
  if (!config) return null;

  return createServerClient(config.url, config.publishableKey, {
    // HttpOnly session cookies (S3); see ./cookies.ts.
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server Components cannot write cookies. That is safe to ignore
          // because proxy.ts refreshes the session cookies on every request to
          // the auth and portal routes. Server Actions and Route Handlers can
          // write, so sign-in and sign-out persist correctly.
        }
      },
    },
  });
}

// Supabase client that never reads or writes the browser's cookies. Used to
// verify one-time email links (confirmation and password recovery): the
// session created by verification lives only in memory for this request and
// is revoked before the action returns, so verifying a link can neither sign
// the visitor in (no account injection) nor replace a session they already have.
export function createIsolatedSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config) return null;
  return createClient(config.url, config.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
