// Browser only: import from Client Components.
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./config";

// Supabase client for Client Components, for public data only. The session
// cookies are HttpOnly (S3, ./cookies.ts), so this client never sees the
// signed-in user: it always acts as an anonymous visitor. Authentication runs
// through the Server Actions in features/auth/authService.ts, and anything that
// needs the user or a role must run on the server. Nothing imports this client
// at present.
//
// createBrowserClient returns a singleton in the browser.
export function createSupabaseBrowserClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config) return null;
  return createBrowserClient(config.url, config.publishableKey);
}
