import "server-only";

import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface AdminClientRow {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  organisation: string | null;
  createdAt: string;
}

export type AdminClientListResult =
  | { status: "ok"; data: AdminClientRow[] }
  | { status: "unavailable" };

export async function listClients(): Promise<AdminClientListResult> {
  await requireAdmin();

  try {
    const supabase = await createSupabaseServerClient();

    if (!supabase) {
      return { status: "unavailable" };
    }

    const clients: AdminClientRow[] = [];
    const pageSize = 100;
    let offset = 0;

    while (true) {
      const { data, error, count } = await supabase
        .from("profiles")
        .select(
          "id, first_name, last_name, email, organisation, created_at",
          { count: "exact" }
        )
        .eq("role", "client")
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + pageSize - 1);

      if (error || !data || count === null) {
        return { status: "unavailable" };
      }

      for (const row of data) {
        clients.push({
          id: row.id,
          firstName: row.first_name,
          lastName: row.last_name,
          email: row.email,
          organisation: row.organisation,
          createdAt: row.created_at,
        });
      }

      offset += data.length;

      if (offset >= count) {
        return { status: "ok", data: clients };
      }

      if (data.length === 0) {
        return { status: "unavailable" };
      }
    }
  } catch {
    return { status: "unavailable" };
  }
}
