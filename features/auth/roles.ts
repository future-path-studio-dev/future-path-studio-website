import "server-only";

export type Role = "client" | "admin";

/**
 * The only part of the request's Supabase client that role resolution needs.
 * The cookie client from createSupabaseServerClient() satisfies it, so the
 * check always runs with the verified user's own session: never a second
 * client, and never a secret or service-role key.
 */
export interface RoleCheckClient {
  rpc(fn: "is_admin"): PromiseLike<{ data: unknown; error: unknown }>;
}

/**
 * Resolves the signed-in user's role from the database.
 *
 * public.is_admin() is the same SECURITY DEFINER function every admin RLS
 * policy uses. It reads profiles.role for auth.uid(), the user named by the
 * access token this request sends, so it only ever reports on the caller's own
 * account, and the app's admin decision always matches the database's.
 * Clients can't change profiles.role (column grants plus the
 * profiles_protect_columns trigger) and sign-up always creates 'client', so
 * admins are only ever assigned by a privileged operator.
 *
 * Least privilege: only a successful call that returns exactly `true` grants
 * "admin". false, null, any other value, an error response or a thrown
 * exception all resolve to "client". Nothing is cached here; getCurrentUser()
 * memoises the result for a single request only.
 *
 * Call it only after the user has been verified with auth.getUser() and their
 * email is confirmed. user_metadata, app_metadata and browser input are never
 * consulted.
 */
export async function resolveRole(supabase: RoleCheckClient): Promise<Role> {
  try {
    const { data, error } = await supabase.rpc("is_admin");
    if (error) {
      console.error("Admin role check failed", errorCode(error));
      return "client";
    }
    return data === true ? "admin" : "client";
  } catch (error) {
    console.error("Admin role check failed", error instanceof Error ? error.name : "unknown");
    return "client";
  }
}

/** Logs only a short error code, never request details or tokens. */
function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error && typeof error.code === "string") {
    return error.code;
  }
  return "unknown";
}
