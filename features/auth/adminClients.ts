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

// Structurally compatible with the shared data contract.
// Reuse the canonical shared types once integrated.
export type Page = {
  page: number;
  pageSize: number;
};

export type PageOf<T> = {
  rows: T[];
  total: number;
};

export type AdminClientListResult =
  | { status: "ok"; data: PageOf<AdminClientRow> }
  | { status: "unavailable" };

const UNAVAILABLE = { status: "unavailable" } as const;

function errorCode(error: unknown): string {
  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[a-zA-Z0-9_]{1,40}$/.test(error.code)
  ) {
    return error.code;
  }

  return "unknown";
}

function logFailure(error: unknown): void {
  console.error("admin clients failed", errorCode(error));
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isValidId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function mapAdminClientRow(
  value: unknown
): AdminClientRow | "invalid" {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return "invalid";
  }

  const row = value as Record<string, unknown>;

  const {
    id,
    first_name,
    last_name,
    email,
    organisation,
    created_at,
  } = row;

  if (
    !isValidId(id) ||
    !isNullableText(first_name) ||
    !isNullableText(last_name) ||
    !isNullableText(email) ||
    !isNullableText(organisation) ||
    typeof created_at !== "string"
  ) {
    return "invalid";
  }

  return {
    id,
    firstName: first_name,
    lastName: last_name,
    email,
    organisation,
    createdAt: created_at,
  };
}

export async function listClients(
  input: Page
): Promise<AdminClientListResult> {
  await requireAdmin();

  if (!input || typeof input !== "object") {
    return UNAVAILABLE;
  }

  const { page, pageSize } = input;

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    return UNAVAILABLE;
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!Number.isSafeInteger(to)) {
    return UNAVAILABLE;
  }

  try {
    const supabase = await createSupabaseServerClient();

    if (!supabase) {
      return UNAVAILABLE;
    }

    const { data, error, count } = await supabase
      .from("profiles")
      .select(
        "id, first_name, last_name, email, organisation, created_at",
        { count: "exact" }
      )
      .eq("role", "client")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);

    if (error) {
      logFailure(error);
      return UNAVAILABLE;
    }

    if (
      !Array.isArray(data) ||
      typeof count !== "number" ||
      !Number.isSafeInteger(count) ||
      count < data.length ||
      data.length > pageSize
    ) {
      logFailure({ code: "invalid_data" });
      return UNAVAILABLE;
    }

    const rows: AdminClientRow[] = [];

    for (const row of data) {
      const mapped = mapAdminClientRow(row);

      if (mapped === "invalid") {
        logFailure({ code: "invalid_data" });
        return UNAVAILABLE;
      }

      rows.push(mapped);
    }

    return {
      status: "ok",
      data: {
        rows,
        total: count,
      },
    };
  } catch (error) {
    logFailure(error);
    return UNAVAILABLE;
  }
}
