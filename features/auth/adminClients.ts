import "server-only";

import { requireAdmin } from "./session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AdminClient = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  organisation: string | null;
  created_at: string;
};

export async function getAdminClients(): Promise<AdminClient[]> {
  await requireAdmin();

  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    throw new Error("Supabase is not configured.");
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id, first_name, last_name, email, organisation, created_at")
    .eq("role", "client")
    .order("created_at", { ascending: false });

  if (error) {
    throw error;
  }

  return data ?? [];
}
