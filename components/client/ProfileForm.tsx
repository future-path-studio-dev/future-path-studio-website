"use client";

import Link from "next/link";
import { useActionState, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import {
  profileFields,
  profileMaxLength,
  requiredProfileFields,
  validateProfile,
  validateProfileField,
  type ProfileErrors,
  type ProfileField,
  type ProfileValues,
} from "@/features/client/profileValidation";
import { updateProfile, type ProfileResult } from "@/features/client/updateProfile";
import type { ClientProfile } from "@/features/client/types";

// Profile & Settings UI (W5, Utsab). Same form patterns as the Contact and
// booking forms. Saving is backend work (see features/client/updateProfile.ts).

const fieldConfig: Record<ProfileField, { label: string; autoComplete: string; placeholder: string }> = {
  firstName: { label: "First name", autoComplete: "given-name", placeholder: "Your first name" },
  lastName: { label: "Last name", autoComplete: "family-name", placeholder: "Your last name" },
  organisation: { label: "Organisation", autoComplete: "organization", placeholder: "e.g. Example Training Institute" },
};

const controlClass =
  "h-14 w-full rounded-fps-medium border border-border bg-surface px-[15px] text-base/[normal] text-foreground placeholder:text-muted outline-none transition-colors focus:border-brand-secondary focus:ring-1 focus:ring-brand-secondary aria-invalid:border-[1.5px] aria-invalid:border-[#c0392b] aria-invalid:px-[14.5px] aria-invalid:focus:ring-[#c0392b] read-only:bg-alternate read-only:text-muted";

const cardClass =
  "flex flex-col gap-5 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.06)] min-[600px]:p-8";

export default function ProfileForm({ profile }: { profile: ClientProfile | null }) {
  const initialValues: ProfileValues = {
    firstName: profile?.firstName ?? "",
    lastName: profile?.lastName ?? "",
    organisation: profile?.organisation ?? "",
  };
  const [result, formAction, pending] = useActionState<ProfileResult, FormData>(updateProfile, { status: "idle" });
  const [values, setValues] = useState<ProfileValues>(initialValues);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [attempted, setAttempted] = useState(false);
  const [handledResult, setHandledResult] = useState<ProfileResult>(result);
  const [focusRequest, setFocusRequest] = useState(0);

  if (result !== handledResult) {
    setHandledResult(result);
    if (result.status === "invalid") {
      setErrors(result.errors);
      setAttempted(true);
      setFocusRequest((n) => n + 1);
    }
  }

  useEffect(() => {
    if (focusRequest === 0) return;
    const first = profileFields.find((field) => errors[field]);
    if (first) document.getElementById(`profile-${first}`)?.focus();
    // Only run when a new focus request is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const field = event.target.name as ProfileField;
    const value = event.target.value;
    setValues((current) => ({ ...current, [field]: value }));
    if (attempted) setErrors((current) => ({ ...current, [field]: validateProfileField(field, value) }));
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const nextErrors = validateProfile(values);
    setAttempted(true);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      event.preventDefault();
      setFocusRequest((n) => n + 1);
    }
  }

  const errorCount = profileFields.filter((field) => errors[field]).length;

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="profile-details-heading" className={cardClass}>
        <h2 id="profile-details-heading" className="text-xl/[normal] font-semibold text-foreground">
          Your details
        </h2>
        <form action={formAction} onSubmit={handleSubmit} noValidate aria-busy={pending} className="flex flex-col gap-5">
          <div className="grid gap-5 min-[600px]:grid-cols-2">
            {profileFields.map((field) => {
              const config = fieldConfig[field];
              const id = `profile-${field}`;
              const error = errors[field];
              const optional = !requiredProfileFields.includes(field);
              return (
                <div key={field} className={`flex flex-col gap-2 ${field === "organisation" ? "min-[600px]:col-span-2" : ""}`}>
                  <label htmlFor={id} className="text-sm/[normal] font-semibold text-foreground">
                    {config.label}
                    {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
                  </label>
                  <input
                    id={id}
                    name={field}
                    value={values[field]}
                    onChange={handleChange}
                    autoComplete={config.autoComplete}
                    placeholder={config.placeholder}
                    maxLength={profileMaxLength[field]}
                    aria-required={optional ? undefined : true}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${id}-error` : undefined}
                    className={controlClass}
                  />
                  {error ? (
                    <p id={`${id}-error`} className="text-[13px]/[normal] text-error">
                      {error}
                    </p>
                  ) : null}
                </div>
              );
            })}
            <div className="flex flex-col gap-2 min-[600px]:col-span-2">
              <label htmlFor="profile-email" className="text-sm/[normal] font-semibold text-foreground">
                Email address
              </label>
              <input
                id="profile-email"
                type="email"
                value={profile?.email ?? ""}
                readOnly
                aria-describedby="profile-email-hint"
                className={controlClass}
              />
              <p id="profile-email-hint" className="text-xs/[normal] text-muted">
                This is the email you sign in with. Contact us if it needs to change.
              </p>
            </div>
          </div>

          <button
            type="submit"
            disabled={pending}
            className="flex h-[52px] w-full items-center justify-center rounded-fps-medium bg-brand-primary px-8 text-base/[normal] font-semibold text-white hover:bg-brand-hover disabled:cursor-wait disabled:bg-[rgba(36,74,104,0.45)] disabled:text-[rgba(255,255,255,0.85)] min-[600px]:w-fit"
          >
            {pending ? "Saving…" : "Save changes"}
          </button>

          <div role="status" className="sr-only">
            {pending ? "Saving your details." : null}
            {!pending && attempted && errorCount > 0
              ? `Your details were not saved. Please correct the ${errorCount === 1 ? "highlighted field" : `${errorCount} highlighted fields`}.`
              : null}
          </div>
          <div aria-live="polite" className="empty:hidden">
            {!pending && result.status === "saved" ? (
              <p className="rounded-fps-medium border border-[#c4e0c6] bg-[#e9f3ea] px-4 py-3 text-sm/[22px] text-foreground">
                <strong className="font-semibold">Saved.</strong> Your details have been updated.
              </p>
            ) : null}
            {!pending && (result.status === "unavailable" || result.status === "error") ? (
              <p className="rounded-fps-medium border border-[#c0392b] bg-[#fdf3f2] px-4 py-3 text-sm/[22px] text-foreground">
                <strong className="font-semibold">Your changes have not been saved.</strong>{" "}
                {result.status === "unavailable"
                  ? "Updating your profile is not available yet."
                  : "Something went wrong. Please try again."}
              </p>
            ) : null}
          </div>
        </form>
      </section>

      <section aria-labelledby="profile-security-heading" className={cardClass}>
        <h2 id="profile-security-heading" className="text-xl/[normal] font-semibold text-foreground">
          Password &amp; security
        </h2>
        <p className="text-sm/[22px] text-muted">
          To change your password, we’ll email you a secure link to set a new one.
        </p>
        <Link
          href="/forgot-password"
          className="inline-flex w-fit items-center rounded-fps-medium border border-brand-primary px-5 py-3 text-sm/[normal] font-semibold text-brand-primary hover:bg-alternate"
        >
          Change password
        </Link>
      </section>
    </div>
  );
}
