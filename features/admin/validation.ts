import {
  ENQUIRY_STATUSES,
  CONSULTATION_STATUSES,
  type EnquiryStatus,
  type ConsultationStatus,
} from "./types";

export function isValidRecordId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

export function isEnquiryStatus(
  value: unknown
): value is EnquiryStatus {
  return ENQUIRY_STATUSES.some((status) => status === value);
}

export function isConsultationStatus(
  value: unknown
): value is ConsultationStatus {
  return CONSULTATION_STATUSES.some((status) => status === value);
}
