"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Saved resources actions (W5-U3, Utsab). See docs/DATA_CONTRACT.md section 9:
//   - save by published resource slug (the server resolves the resource id);
//   - remove by saved-row id only (never by slug), so a client can remove their
//     own entry even after the resource is unpublished;
//   - duplicate save (23505) is an explicit idempotent outcome;
//   - success is returned only after the database acknowledges the write.
//
// The public resource detail page uses saveResource() from a guest-friendly
// control, so it returns "unauthenticated" instead of redirecting. The same
// verified-session check (getCurrentUser) is used; nothing is written for a
// guest.

export type SaveResourceResult =
  | { status: "saved" }
  | { status: "already_saved" }
  | { status: "unauthenticated" }
  | { status: "not_found" }
  | { status: "unavailable" }
  | { status: "error" };

export type RemoveSavedResourceResult =
  | { status: "removed" }
  | { status: "unauthenticated" }
  | { status: "not_found" }
  | { status: "unavailable" }
  | { status: "error" };

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return "unknown";
}

export async function saveResource(input: { resourceSlug: string }): Promise<SaveResourceResult> {
  const user = await getCurrentUser();
  if (!user) return { status: "unauthenticated" };

  const slug = typeof input?.resourceSlug === "string" ? input.resourceSlug.trim() : "";
  if (!SLUG_PATTERN.test(slug)) return { status: "not_found" };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "unavailable" };

  try {
    // Resolve only a published resource. Until Binaya's shared catalogue
    // resolver (features/catalogue/public.ts, W5-B2) lands, query it here with
    // the same published-only rule; swap this call for resolvePublishedResourceId.
    const { data: resource, error: lookupError } = await supabase
      .from("resources")
      .select("id")
      .eq("slug", slug)
      .eq("is_published", true)
      .maybeSingle();

    if (lookupError) {
      console.error("saved resource lookup failed", errorCode(lookupError));
      return { status: "error" };
    }
    if (!resource || typeof resource.id !== "string") return { status: "not_found" };

    const { error } = await supabase.from("saved_resources").insert({ resource_id: resource.id });

    if (error) {
      const code = errorCode(error);
      if (code === "23505") return { status: "already_saved" };
      if (code === "42501") return { status: "unauthenticated" };
      console.error("saved resource insert failed", code);
      return { status: "error" };
    }

    revalidatePath("/client/saved-resources");
    return { status: "saved" };
  } catch (error) {
    console.error("saved resource insert failed", errorCode(error));
    return { status: "error" };
  }
}

export async function removeSavedResource(savedId: string): Promise<RemoveSavedResourceResult> {
  const user = await getCurrentUser();
  if (!user) return { status: "unauthenticated" };

  const id = typeof savedId === "string" ? savedId.trim() : "";
  if (!UUID_PATTERN.test(id)) return { status: "not_found" };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "unavailable" };

  try {
    const { data, error } = await supabase
      .from("saved_resources")
      .delete()
      .eq("id", id)
      .select("id");

    if (error) {
      const code = errorCode(error);
      if (code === "42501") return { status: "unauthenticated" };
      console.error("saved resource delete failed", code);
      return { status: "error" };
    }
    if (!Array.isArray(data) || data.length === 0) {
      // Missing, or owned by another user: the delete policy matches no row.
      return { status: "not_found" };
    }

    revalidatePath("/client/saved-resources");
    return { status: "removed" };
  } catch (error) {
    console.error("saved resource delete failed", errorCode(error));
    return { status: "error" };
  }
}
