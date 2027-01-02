// Shared validation for the consultation booking form. Used by the browser
// (instant feedback) and by the submitConsultation Server Action
// (authoritative check), so both sides apply exactly the same rules.
//
// Field limits match public.consultation_requests in
// supabase/migrations/20261127000000_initial_schema.sql (Prokash, W1.3):
// first_name/last_name 1–100, email 1–254, phone ≤ 40, message ≤ 5000,
// preferred_date DATE, service_id → public.services.
//
// Date rules (from tomorrow, within 6 months, weekdays only) are a team
// assumption, not a confirmed client requirement. See
// docs/BOOKING_IMPLEMENTATION.md.

import { services } from "../services/services";

export const bookingFields = [
  "service",
  "firstName",
  "lastName",
  "email",
  "phone",
  "preferredDate",
  "message",
] as const;

export type BookingField = (typeof bookingFields)[number];
export type BookingValues = Record<BookingField, string>;
export type BookingErrors = Partial<Record<BookingField, string>>;

export const requiredBookingFields: readonly BookingField[] = [
  "service",
  "firstName",
  "lastName",
  "email",
  "preferredDate",
];

export const bookingMaxLength: Record<BookingField, number> = {
  service: 160,
  firstName: 100,
  lastName: 100,
  email: 254,
  phone: 40,
  preferredDate: 10,
  message: 5000,
};

export const emptyBooking: BookingValues = {
  service: "",
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  preferredDate: "",
  message: "",
};

/** How far ahead a consultation can be requested. */
export const bookingWindowDays = 183;

const requiredMessage: Record<BookingField, string> = {
  service: "Please select a service.",
  firstName: "First name is required.",
  lastName: "Last name is required.",
  email: "Please enter a valid email address.",
  phone: "Please enter a valid phone number.",
  preferredDate: "Please choose a preferred date.",
  message: "Please enter your message.",
};

const tooLongMessage: Record<BookingField, string> = {
  service: "Please select a service.",
  firstName: `First name must be ${bookingMaxLength.firstName} characters or fewer.`,
  lastName: `Last name must be ${bookingMaxLength.lastName} characters or fewer.`,
  email: "Please enter a valid email address.",
  phone: "Please enter a valid phone number.",
  preferredDate: "Please enter a valid date.",
  message: `Message must be ${bookingMaxLength.message} characters or fewer.`,
};

// Deliberately simple: one "@", a dot in the domain, no spaces.
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Digits with optional spaces, brackets, dashes and a leading "+".
const phonePattern = /^\+?[\d\s()-]+$/;
const isoDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/;

export const serviceOptions = services.map(({ slug, name }) => ({ slug, name }));

export function isKnownService(slug: string) {
  return serviceOptions.some((option) => option.slug === slug);
}

// ---------------------------------------------------------------------------
// Dates. All dates are plain "YYYY-MM-DD" strings in Sydney time, which is
// what <input type="date"> produces and what a Postgres DATE column stores.
// ---------------------------------------------------------------------------

/** Today's date in Sydney as YYYY-MM-DD. */
export function todayInSydney(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function parseIsoDate(value: string): Date | null {
  const match = isoDatePattern.exec(value);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // Rejects impossible dates such as 2026-02-30.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date;
}

export function addDays(isoDate: string, days: number): string {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Earliest and latest dates the date picker should allow. */
export function bookingDateRange(today: string) {
  return { min: addDays(today, 1), max: addDays(today, bookingWindowDays) };
}

export function formatBookingDate(isoDate: string): string {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("en-AU", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function validatePreferredDate(value: string, today: string): string | undefined {
  const date = parseIsoDate(value);
  if (!date) return "Please enter a valid date.";
  const { min, max } = bookingDateRange(today);
  if (value < min) return "Please choose a date from tomorrow onwards.";
  if (value > max) return "Please choose a date within the next 6 months.";
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) {
    return "Consultations are available Monday to Friday. Please choose a weekday.";
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Field and form validation
// ---------------------------------------------------------------------------

export function validateBookingField(
  field: BookingField,
  rawValue: string,
  today: string = todayInSydney(),
): string | undefined {
  const value = rawValue.trim();

  if (!value) {
    return requiredBookingFields.includes(field) ? requiredMessage[field] : undefined;
  }
  if (value.length > bookingMaxLength[field]) return tooLongMessage[field];

  switch (field) {
    case "service":
      return isKnownService(value) ? undefined : requiredMessage.service;
    case "email":
      return emailPattern.test(value) ? undefined : requiredMessage.email;
    case "phone": {
      const digits = value.replace(/\D/g, "").length;
      return phonePattern.test(value) && digits >= 8 && digits <= 15
        ? undefined
        : requiredMessage.phone;
    }
    case "preferredDate":
      return validatePreferredDate(value, today);
    default:
      return undefined;
  }
}

export function validateBooking(values: BookingValues, today: string = todayInSydney()): BookingErrors {
  const errors: BookingErrors = {};
  for (const field of bookingFields) {
    const error = validateBookingField(field, values[field], today);
    if (error) errors[field] = error;
  }
  return errors;
}

export function readBooking(formData: FormData): BookingValues {
  const values = { ...emptyBooking };
  for (const field of bookingFields) {
    const value = formData.get(field);
    values[field] = typeof value === "string" ? value : "";
  }
  return values;
}

export function trimBooking(values: BookingValues): BookingValues {
  const trimmed = { ...values };
  for (const field of bookingFields) trimmed[field] = values[field].trim();
  return trimmed;
}
