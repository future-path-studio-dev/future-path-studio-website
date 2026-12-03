import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabaseConfig } from "./config";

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
          // write, so sign-in, sign-out and confirmation persist correctly.
        }
      },
    },
  });
}
