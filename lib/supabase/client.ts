// Browser only: import from Client Components.
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "./config";

// Supabase client for Client Components (for example, listening to auth state
// changes or reading public data with RLS). Authentication itself runs through
// the Server Actions in features/auth/authService.ts, and authorisation must
// always be checked on the server; never rely on this client for access control.
//
// createBrowserClient returns a singleton in the browser.
export function createSupabaseBrowserClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config) return null;
  return createBrowserClient(config.url, config.publishableKey);
}
