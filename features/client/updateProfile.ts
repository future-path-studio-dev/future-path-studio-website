"use server";

import { requireUser } from "@/features/auth/session";
import { readProfile, validateProfile, type ProfileErrors, type ProfileValues } from "./profileValidation";

export type ProfileResult =
  | { status: "idle" }
  | { status: "invalid"; errors: ProfileErrors; values: ProfileValues }
  | { status: "unavailable"; values: ProfileValues }
  | { status: "error"; values: ProfileValues }
  | { status: "saved"; values: ProfileValues };

// Server Action behind the Profile & Settings form. Verifies the user's
// session before reading or processing profile input.
//
// Persistence (W5-U3): update public.profiles for the verified user id through
// the user's own Supabase session, trimming values and storing an empty
// organisation as NULL. Never let this action change role or email.
export async function updateProfile(_previous: ProfileResult, formData: FormData): Promise<ProfileResult> {
  await requireUser();

  const values = readProfile(formData);
  const errors = validateProfile(values);
  if (Object.keys(errors).length > 0) {
    return { status: "invalid", errors, values };
  }

  return { status: "unavailable", values };
}
