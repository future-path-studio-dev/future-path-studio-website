import type { ConsultationStatus, EnquiryStatus } from "./types";

// Display helpers for the client portal. Dates are shown in Sydney time.

const dateFormat = new Intl.DateTimeFormat("en-AU", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Australia/Sydney",
});

const longDateFormat = new Intl.DateTimeFormat("en-AU", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** "28 Nov 2026" from an ISO timestamp. */
export function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateFormat.format(date);
}

/** "Wed, 16 Dec 2026" from a YYYY-MM-DD date (no time zone shift). */
export function formatCalendarDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const [, year, month, day] = match.map(Number);
  return longDateFormat.format(new Date(Date.UTC(year, month - 1, day)));
}

export type StatusTone = "info" | "progress" | "success" | "neutral" | "danger";

export const enquiryStatusDisplay: Record<EnquiryStatus, { label: string; tone: StatusTone }> = {
  new: { label: "New", tone: "info" },
  in_progress: { label: "In progress", tone: "progress" },
  resolved: { label: "Resolved", tone: "success" },
};

export const consultationStatusDisplay: Record<ConsultationStatus, { label: string; tone: StatusTone }> = {
  pending: { label: "Pending", tone: "progress" },
  confirmed: { label: "Confirmed", tone: "info" },
  completed: { label: "Completed", tone: "success" },
  cancelled: { label: "Cancelled", tone: "danger" },
};

/** Open items: enquiries not yet resolved, consultations pending or confirmed. */
export function isOpenEnquiry(status: EnquiryStatus) {
  return status !== "resolved";
}

export function isUpcomingConsultation(status: ConsultationStatus) {
  return status === "pending" || status === "confirmed";
}
