import "server-only";

import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { errorSummary } from "@/lib/errorSummary";
import { resolveRole, type Role } from "./roles";

// Data Access Layer for authentication. Every protected page, Server Action
// and data function must call requireUser() or requireAdmin() itself; the
// proxy redirect is only an optimisation and layouts are not a security boundary.

export type CurrentUser = { id: string; email: string | null; role: Role };

/**
 * The verified, email-confirmed user for this request, or null.
 *
 * Uses auth.getUser(), which validates the session with the Supabase Auth
 * server on every call, so revoked, expired or deleted sessions are rejected.
 * Accounts awaiting email confirmation are never treated as signed in.
 * The role comes from public.is_admin(), called with this same client, and so
 * with the verified user's own session (see roles.ts).
 * Memoised per request with React cache(), so a demotion takes effect on the
 * user's next request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  // Wait for a real request before touching the session. cookies() alone is not
  // enough: with partialPrefetching, the App Shell prefetch prerender resolves
  // cookies(), and the Supabase SDK then reads Date.now() (session expiry
  // check), which Cache Components rejects during any prerender. connection()
  // keeps every prerender out of this function and, because it throws inside a
  // "use cache" scope, also stops the verified user being cached across requests.
  await connection();

  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) return null;
    if (!data.user.email_confirmed_at) return null;
    // Only verified, confirmed users reach the role check.
    return { id: data.user.id, email: data.user.email ?? null, role: await resolveRole(supabase) };
  } catch (error) {
    console.error("Session verification failed", errorSummary(error));
    return null;
  }
});

/** Returns the signed-in user or redirects to /login. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Returns the signed-in admin; redirects guests to /login and clients to /client. */
export async function requireAdmin(): Promise<CurrentUser> {
  const user = await requireUser();
  if (user.role !== "admin") redirect("/client");
  return user;
}
