import type {
  ClientEnquiry,
  ClientConsultation,
  EnquiryStatus,
  ConsultationStatus,
} from "@/features/client/types";

export type { EnquiryStatus, ConsultationStatus };

export const ENQUIRY_STATUSES = [
  "new",
  "in_progress",
  "resolved",
] as const satisfies readonly EnquiryStatus[];

export const CONSULTATION_STATUSES = [
  "pending",
  "confirmed",
  "completed",
  "cancelled",
] as const satisfies readonly ConsultationStatus[];

export interface AdminEnquiryRow extends ClientEnquiry {
  resourceSlug: string | null;
  firstName: string;
  lastName: string;
  email: string;
  userId: string | null;
}

export interface AdminConsultationRow extends ClientConsultation {
  phone: string | null;
  firstName: string;
  lastName: string;
  email: string;
  userId: string | null;
}

export type Page = {
  page: number;
  pageSize: number;
};

export type PageOf<T> = {
  rows: T[];
  total: number;
};

// Structurally matches the shared portal contract.
// Reuse the canonical export once it lands in develop.
export type PortalResult<T> =
  | { status: "ok"; data: T }
  | { status: "unavailable" };

export type StatusUpdateResult =
  | "ok"
  | "not_found"
  | "invalid"
  | "unavailable";
