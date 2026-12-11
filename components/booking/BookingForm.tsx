"use client";

import { useActionState, useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { submitConsultation } from "@/features/consultations/submitConsultation";
import { initialBookingResult, type BookingResult, type BookingSummary } from "@/features/consultations/types";
import {
  bookingDateRange,
  bookingFields,
  bookingMaxLength,
  emptyBooking,
  requiredBookingFields,
  serviceOptions,
  validateBooking,
  validateBookingField,
  type BookingErrors,
  type BookingField,
  type BookingValues,
} from "@/features/consultations/validation";

// Consultation booking form (W4, Utsab). Follows the Contact form patterns
// (components/contact/ContactForm.tsx) so both forms behave the same way:
// browser validation after the first submit, the same rules re-checked in the
// Server Action, focus on the first invalid field, and screen-reader status.

type FieldConfig = {
  label: string;
  placeholder?: string;
  type?: "text" | "email" | "tel" | "date";
  autoComplete?: string;
  hint?: string;
};

const fieldConfig: Record<Exclude<BookingField, "service" | "message">, FieldConfig> = {
  firstName: { label: "First name", placeholder: "Your first name", autoComplete: "given-name" },
  lastName: { label: "Last name", placeholder: "Your last name", autoComplete: "family-name" },
  email: { label: "Email address", placeholder: "name@example.com", type: "email", autoComplete: "email" },
  phone: { label: "Phone number", placeholder: "e.g. 0400 000 000", type: "tel", autoComplete: "tel" },
  preferredDate: {
    label: "Preferred date",
    type: "date",
    hint: "Monday to Friday, from tomorrow up to 6 months ahead.",
  },
};

const controlClass =
  "w-full rounded-fps-medium border border-border bg-surface px-[15px] text-base/[normal] text-foreground placeholder:text-muted outline-none transition-colors focus:border-brand-secondary focus:ring-1 focus:ring-brand-secondary aria-invalid:border-[1.5px] aria-invalid:border-[#c0392b] aria-invalid:px-[14.5px] aria-invalid:focus:ring-[#c0392b]";

const labelClass = "text-[13px]/[normal] font-semibold text-foreground min-[600px]:text-sm/[normal]";

type FormControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

type BookingFormProps = {
  /** Service slug to preselect, e.g. from /book-consultation?service=tas-development. */
  initialService?: string;
  /** Today's date in Sydney (YYYY-MM-DD), supplied by the server. */
  today: string;
  onSuccess: (summary: BookingSummary) => void;
};

export default function BookingForm({ initialService = "", today, onSuccess }: BookingFormProps) {
  const [result, formAction, pending] = useActionState<BookingResult, FormData>(
    submitConsultation,
    initialBookingResult,
  );
  const [values, setValues] = useState<BookingValues>({ ...emptyBooking, service: initialService });
  const [errors, setErrors] = useState<BookingErrors>({});
  const [attempted, setAttempted] = useState(false);
  // Start from the initial state (not `result`) so a result that arrives with
  // the first render, e.g. after a submit before JavaScript loaded, is applied.
  const [handledResult, setHandledResult] = useState<BookingResult>(initialBookingResult);
  const [focusRequest, setFocusRequest] = useState(0);
  const dateRange = bookingDateRange(today);

  // Apply a new server result once (server-side validation can still reject input).
  if (result !== handledResult) {
    setHandledResult(result);
    if (result.status === "invalid") {
      setErrors(result.errors);
      setAttempted(true);
      setFocusRequest((n) => n + 1);
    }
  }

  useEffect(() => {
    if (result.status === "success") onSuccess(result.summary);
  }, [result, onSuccess]);

  useEffect(() => {
    if (focusRequest === 0) return;
    const first = bookingFields.find((field) => errors[field]);
    if (first) document.getElementById(`booking-${first}`)?.focus();
    // Only run when a new focus request is made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  function handleChange(event: ChangeEvent<FormControl>) {
    const field = event.target.name as BookingField;
    const value = event.target.value;
    setValues((current) => ({ ...current, [field]: value }));
    if (attempted) {
      setErrors((current) => ({ ...current, [field]: validateBookingField(field, value, today) }));
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const nextErrors = validateBooking(values, today);
    setAttempted(true);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      event.preventDefault();
      setFocusRequest((n) => n + 1);
    }
  }

  const errorCount = bookingFields.filter((field) => errors[field]).length;
  const showUnavailable = !pending && result.status === "unavailable";
  const showFailure = !pending && result.status === "error";

  function fieldProps(field: BookingField) {
    const error = errors[field];
    const id = `booking-${field}`;
    const hint = field in fieldConfig ? fieldConfig[field as keyof typeof fieldConfig].hint : undefined;
    const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
    return {
      id,
      name: field,
      value: values[field],
      onChange: handleChange,
      "aria-required": requiredBookingFields.includes(field) ? true : undefined,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": describedBy || undefined,
    } as const;
  }

  function renderLabel(field: BookingField, text: string) {
    const optional = !requiredBookingFields.includes(field);
    return (
      <label htmlFor={`booking-${field}`} className={labelClass}>
        {text}
        {optional ? <span className="font-normal text-muted"> (optional)</span> : null}
      </label>
    );
  }

  function renderMessages(field: BookingField) {
    const id = `booking-${field}`;
    const hint = field in fieldConfig ? fieldConfig[field as keyof typeof fieldConfig].hint : undefined;
    const error = errors[field];
    return (
      <>
        {hint ? (
          <p id={`${id}-hint`} className="text-xs/[normal] text-muted">
            {hint}
          </p>
        ) : null}
        {error ? (
          <p id={`${id}-error`} className="text-[13px]/[normal] text-error">
            {error}
          </p>
        ) : null}
      </>
    );
  }

  function renderInput(field: keyof typeof fieldConfig) {
    const config = fieldConfig[field];
    const isDate = config.type === "date";
    return (
      <div key={field} className="flex min-w-0 flex-1 flex-col gap-[7px] min-[600px]:gap-2">
        {renderLabel(field, config.label)}
        <input
          {...fieldProps(field)}
          type={config.type ?? "text"}
          placeholder={config.placeholder}
          autoComplete={config.autoComplete}
          maxLength={isDate ? undefined : bookingMaxLength[field]}
          min={isDate ? dateRange.min : undefined}
          max={isDate ? dateRange.max : undefined}
          className={`${controlClass} h-14`}
        />
        {renderMessages(field)}
      </div>
    );
  }

  return (
    <section
      aria-labelledby="booking-form-heading"
      className="flex flex-col items-start gap-4 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.1)] min-[600px]:gap-5 min-[600px]:p-9"
    >
      <h2
        id="booking-form-heading"
        className="text-xl/[normal] font-semibold text-foreground min-[600px]:text-[26px]/[normal]"
      >
        Request a consultation
      </h2>
      <form
        action={formAction}
        onSubmit={handleSubmit}
        noValidate
        aria-busy={pending}
        className="flex w-full flex-col gap-4 min-[600px]:gap-5"
      >
        {/* Service selection */}
        <div className="flex flex-col gap-[7px] min-[600px]:gap-2">
          {renderLabel("service", "Service")}
          <div className="relative">
            <select
              {...fieldProps("service")}
              className={`${controlClass} h-14 appearance-none pr-11 ${values.service ? "" : "text-muted"}`}
            >
              <option value="" disabled>
                Select a service
              </option>
              {serviceOptions.map((option) => (
                <option key={option.slug} value={option.slug} className="text-foreground">
                  {option.name}
                </option>
              ))}
            </select>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-xs text-muted"
            >
              ▼
            </span>
          </div>
          {renderMessages("service")}
        </div>

        <div className="flex flex-col gap-4 min-[600px]:flex-row min-[600px]:gap-[18px]">
          {renderInput("firstName")}
          {renderInput("lastName")}
        </div>
        <div className="flex flex-col gap-4 min-[600px]:flex-row min-[600px]:gap-[18px]">
          {renderInput("email")}
          {renderInput("phone")}
        </div>
        {renderInput("preferredDate")}

        {/* Message */}
        <div className="flex flex-col gap-[7px] min-[600px]:gap-2">
          {renderLabel("message", "What would you like to discuss?")}
          <textarea
            {...fieldProps("message")}
            rows={4}
            maxLength={bookingMaxLength.message}
            placeholder="e.g. We are preparing for an upcoming audit and would like help reviewing our TAS."
            className={`${controlClass} h-[110px] resize-y py-3.5 min-[600px]:h-[120px]`}
          />
          {renderMessages("message")}
        </div>

        <button
          type="submit"
          disabled={pending}
          className="flex h-[52px] w-full items-center justify-center gap-2 rounded-fps-medium bg-brand-primary text-base/[normal] font-semibold text-white hover:bg-brand-hover disabled:cursor-wait disabled:bg-[rgba(36,74,104,0.45)] disabled:text-[rgba(255,255,255,0.85)] min-[600px]:h-[54px]"
        >
          {pending ? (
            <>
              <span
                aria-hidden="true"
                className="size-4 animate-spin rounded-full border-2 border-white/40 border-t-white motion-reduce:animate-none"
              />
              Submitting…
            </>
          ) : (
            "Request Consultation"
          )}
        </button>

        {/* Screen-reader announcements. */}
        <div id="booking-status-sr" role="status" className="sr-only">
          {pending ? "Sending your consultation request." : null}
          {!pending && attempted && errorCount > 0
            ? `Your request was not sent. Please correct the ${errorCount === 1 ? "highlighted field" : `${errorCount} highlighted fields`}.`
            : null}
        </div>

        {/* Visible send result, shown only when a send did not succeed. */}
        <div id="booking-status" aria-live="polite" className="empty:hidden">
          {showUnavailable ? (
            <p className="rounded-fps-medium border border-[#c0392b] bg-[#fdf3f2] px-4 py-3 text-sm/[22px] text-foreground">
              <strong className="font-semibold">Your request has not been sent.</strong> Online
              booking is not available yet. Please email us at{" "}
              <a href="mailto:hello@futurepathstudio.com" className="font-semibold text-brand-primary underline">
                hello@futurepathstudio.com
              </a>{" "}
              with your preferred service and date.
            </p>
          ) : null}
          {showFailure ? (
            <p className="rounded-fps-medium border border-[#c0392b] bg-[#fdf3f2] px-4 py-3 text-sm/[22px] text-foreground">
              <strong className="font-semibold">Your request has not been sent.</strong> Something
              went wrong. Please try again, or email us at{" "}
              <a href="mailto:hello@futurepathstudio.com" className="font-semibold text-brand-primary underline">
                hello@futurepathstudio.com
              </a>
              .
            </p>
          ) : null}
        </div>

        <p className="text-[13px]/[normal] text-muted">
          This is a request, not a confirmed booking. We will contact you to confirm a time.
        </p>
      </form>
    </section>
  );
}
