import "server-only";

export type Role = "client" | "admin";

// BLOCKED: waiting on PR #17 (database schema) and an approved RLS migration.
//
// Admin permission must come from a trusted, database-enforced source. The
// planned source is public.profiles.role from PR #17, but that PR has not been
// approved or merged and its RLS policies are still a draft. Without RLS, a
// user could update their own profiles.role to 'admin', so reading it now would
// be insecure. user_metadata is user-editable and is never used for roles.
//
// Until then every authenticated user resolves to "client" (least privilege),
// so /admin and every admin-only operation are denied for everyone.
//
// Once the migration is approved and applied, replace the body with a query
// made through the user's own session (so RLS applies), for example:
//
//   const { data, error } = await supabase
//     .from("profiles").select("role").eq("id", userId).single();
//   return !error && data?.role === "admin" ? "admin" : "client";
//
// That is only safe when RLS (or a column privilege or trigger) prevents users
// from changing their own role. See docs/AUTH_INTEGRATION.md.
export async function resolveRole(): Promise<Role> {
  return "client";
}
