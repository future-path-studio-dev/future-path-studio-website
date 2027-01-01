// Validation for the client Profile & Settings form. Used by the browser and
// by the updateProfile Server Action. Limits match public.profiles
// (first_name/last_name ≤ 100, organisation ≤ 200). Email is not editable
// here: changing it goes through Supabase Auth.

export const profileFields = ["firstName", "lastName", "organisation"] as const;

export type ProfileField = (typeof profileFields)[number];
export type ProfileValues = Record<ProfileField, string>;
export type ProfileErrors = Partial<Record<ProfileField, string>>;

export const profileMaxLength: Record<ProfileField, number> = {
  firstName: 100,
  lastName: 100,
  organisation: 200,
};

export const requiredProfileFields: readonly ProfileField[] = ["firstName", "lastName"];

const requiredMessage: Record<ProfileField, string> = {
  firstName: "First name is required.",
  lastName: "Last name is required.",
  organisation: "Organisation is required.",
};

const label: Record<ProfileField, string> = {
  firstName: "First name",
  lastName: "Last name",
  organisation: "Organisation",
};

export function validateProfileField(field: ProfileField, rawValue: string): string | undefined {
  const value = rawValue.trim();
  if (!value) return requiredProfileFields.includes(field) ? requiredMessage[field] : undefined;
  if (value.length > profileMaxLength[field]) {
    return `${label[field]} must be ${profileMaxLength[field]} characters or fewer.`;
  }
  return undefined;
}

export function validateProfile(values: ProfileValues): ProfileErrors {
  const errors: ProfileErrors = {};
  for (const field of profileFields) {
    const error = validateProfileField(field, values[field]);
    if (error) errors[field] = error;
  }
  return errors;
}

export function readProfile(formData: FormData): ProfileValues {
  const values = { firstName: "", lastName: "", organisation: "" };
  for (const field of profileFields) {
    const value = formData.get(field);
    values[field] = typeof value === "string" ? value : "";
  }
  return values;
}
