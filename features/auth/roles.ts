import "server-only";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type Role = "client" | "admin";

export async function resolveRole(userId: string): Promise<Role> {
  const supabase = await createSupabaseServerClient();

  if (!supabase) return "client";

  const { data, error } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();

  if (error || data?.role !== "admin") {
    return "client";
  }

  return "admin";
}
