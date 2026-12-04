"use server";

import { readProfile, validateProfile, type ProfileErrors, type ProfileValues } from "./profileValidation";

export type ProfileResult =
  | { status: "idle" }
  | { status: "invalid"; errors: ProfileErrors; values: ProfileValues }
  | { status: "unavailable"; values: ProfileValues }
  | { status: "error"; values: ProfileValues }
  | { status: "saved"; values: ProfileValues };

// Server Action behind the Profile & Settings form. Re-validates every field.
//
// Saving is backend work (Binaya, W5): call requireUser() (PR #21), then
// update public.profiles for that user id through the user's own Supabase
// session, trimming values and storing an empty organisation as NULL. Never
// let this action change role or email. Until then it reports "unavailable".
export async function updateProfile(_previous: ProfileResult, formData: FormData): Promise<ProfileResult> {
  const values = readProfile(formData);
  const errors = validateProfile(values);
  if (Object.keys(errors).length > 0) {
    return { status: "invalid", errors, values };
  }

  return { status: "unavailable", values };
}
