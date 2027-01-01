import {
  ENQUIRY_STATUSES,
  CONSULTATION_STATUSES,
  type EnquiryStatus,
  type ConsultationStatus,
  type AdminEnquiryRow,
  type AdminConsultationRow,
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

function isObject(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
  );
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNullableId(value: unknown): value is string | null {
  return value === null || isValidRecordId(value);
}

export function mapAdminEnquiryRow(
  row: unknown
): AdminEnquiryRow | "invalid" {
  if (!isObject(row)) return "invalid";

  const {
    id,
    user_id,
    source,
    resource_slug,
    resource_title,
    first_name,
    last_name,
    email,
    subject,
    message,
    status,
    created_at,
  } = row;

  if (
    !isValidRecordId(id) ||
    !isNullableId(user_id) ||
    (source !== "contact_page" && source !== "resource") ||
    !isNullableText(resource_slug) ||
    !isNullableText(resource_title) ||
    typeof first_name !== "string" ||
    typeof last_name !== "string" ||
    typeof email !== "string" ||
    typeof subject !== "string" ||
    typeof message !== "string" ||
    !isEnquiryStatus(status) ||
    typeof created_at !== "string"
  ) {
    return "invalid";
  }

  return {
    id,
    userId: user_id,
    source,
    resourceSlug: resource_slug,
    resourceTitle: resource_title,
    firstName: first_name,
    lastName: last_name,
    email,
    subject,
    message,
    status,
    createdAt: created_at,
  };
}

// Accept a nullable embedded relation or a single related row.
// Undefined represents an invalid database response.
function mapServiceName(value: unknown): string | null | undefined {
  if (value === null) return null;

  if (Array.isArray(value)) {
    if (value.length === 0) return null;
    if (value.length !== 1) return undefined;
    value = value[0];
  }

  if (!isObject(value) || typeof value.title !== "string") {
    return undefined;
  }

  return value.title;
}

export function mapAdminConsultationRow(
  row: unknown
): AdminConsultationRow | "invalid" {
  if (!isObject(row)) return "invalid";

  const {
    id,
    user_id,
    service_id,
    first_name,
    last_name,
    email,
    phone,
    preferred_date,
    message,
    status,
    created_at,
    services,
  } = row;

  const serviceName = mapServiceName(services);

  if (
    !isValidRecordId(id) ||
    !isNullableId(user_id) ||
    !isNullableId(service_id) ||
    typeof first_name !== "string" ||
    typeof last_name !== "string" ||
    typeof email !== "string" ||
    !isNullableText(phone) ||
    !isNullableText(preferred_date) ||
    !isNullableText(message) ||
    !isConsultationStatus(status) ||
    typeof created_at !== "string" ||
    serviceName === undefined ||
    (service_id === null && serviceName !== null)
  ) {
    return "invalid";
  }

  return {
    id,
    userId: user_id,
    firstName: first_name,
    lastName: last_name,
    email,
    serviceName,
    phone,
    preferredDate: preferred_date,
    message,
    status,
    createdAt: created_at,
  };
}
