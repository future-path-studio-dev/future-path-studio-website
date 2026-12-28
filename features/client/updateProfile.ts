"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { readProfile, validateProfile, type ProfileErrors, type ProfileValues } from "./profileValidation";

export type ProfileResult =
  | { status: "idle" }
  | { status: "invalid"; errors: ProfileErrors; values: ProfileValues }
  | { status: "unavailable"; values: ProfileValues }
  | { status: "error"; values: ProfileValues }
  | { status: "saved"; values: ProfileValues };

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return "unknown";
}

// Server Action behind the Profile & Settings form (W5-U3, Utsab).
// Verifies the user's session before reading or processing profile input, then
// updates only the caller's own row through their cookie client (RLS and the
// column grant enforce the same rule in the database). It never sends email,
// role or id, and reports success only when the update matched a row.
export async function updateProfile(_previous: ProfileResult, formData: FormData): Promise<ProfileResult> {
  const user = await requireUser();

  const values = readProfile(formData);
  const errors = validateProfile(values);
  if (Object.keys(errors).length > 0) {
    return { status: "invalid", errors, values };
  }

  const trimmed: ProfileValues = {
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    organisation: values.organisation.trim(),
  };

  const supabase = await createSupabaseServerClient();
  if (!supabase) return { status: "unavailable", values: trimmed };

  try {
    const { data, error } = await supabase
      .from("profiles")
      .update({
        first_name: trimmed.firstName,
        last_name: trimmed.lastName,
        organisation: trimmed.organisation || null,
      })
      .eq("id", user.id)
      .select("id");

    if (error) {
      console.error("profile update failed", errorCode(error));
      return { status: "error", values: trimmed };
    }
    if (!Array.isArray(data) || data.length === 0) {
      // Zero rows: the profile row is missing or not owned by this user.
      console.error("profile update failed", "zero_rows");
      return { status: "error", values: trimmed };
    }

    revalidatePath("/client/profile");
    return { status: "saved", values: trimmed };
  } catch (error) {
    console.error("profile update failed", errorCode(error));
    return { status: "error", values: trimmed };
  }
}
