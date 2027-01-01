import "server-only";

import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type {
  AdminEnquiryRow,
  AdminConsultationRow,
  EnquiryStatus,
  ConsultationStatus,
  Page,
  PageOf,
  PortalResult,
  StatusUpdateResult,
} from "./types";

import {
  isValidRecordId,
  isEnquiryStatus,
  isConsultationStatus,
  mapAdminEnquiryRow,
  mapAdminConsultationRow,
} from "./validation";

const UNAVAILABLE = { status: "unavailable" } as const;

const ENQUIRY_COLUMNS =
  "id, user_id, source, resource_slug, resource_title, first_name, last_name, email, subject, message, status, created_at";

const CONSULTATION_COLUMNS =
  "id, user_id, service_id, first_name, last_name, email, phone, preferred_date, message, status, created_at, services(title)";

function errorCode(error: unknown): string {
  if (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[a-zA-Z0-9_]{1,40}$/.test(error.code)
  ) {
    return error.code;
  }

  return "unknown";
}

function logFailure(area: string, error: unknown): void {
  console.error(`admin ${area} failed`, errorCode(error));
}

function getPageRange(input: Page) {
  if (!input || typeof input !== "object") return null;

  const { page, pageSize } = input;

  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    return null;
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!Number.isSafeInteger(to)) return null;

  return { from, to };
}

function mapPage<T>(
  area: string,
  data: unknown,
  count: unknown,
  mapper: (row: unknown) => T | "invalid"
): PortalResult<PageOf<T>> {
  if (
    !Array.isArray(data) ||
    typeof count !== "number" ||
    !Number.isSafeInteger(count) ||
    count < data.length
  ) {
    logFailure(area, { code: "invalid_data" });
    return UNAVAILABLE;
  }

  const rows: T[] = [];

  for (const row of data) {
    const mapped = mapper(row);

    if (mapped === "invalid") {
      logFailure(area, { code: "invalid_data" });
      return UNAVAILABLE;
    }

    rows.push(mapped);
  }

  return {
    status: "ok",
    data: { rows, total: count },
  };
}

export async function listEnquiries(
  page: Page
): Promise<PortalResult<PageOf<AdminEnquiryRow>>> {
  await requireAdmin();

  const range = getPageRange(page);
  if (!range) return UNAVAILABLE;

  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return UNAVAILABLE;

    const { data, error, count } = await supabase
      .from("enquiries")
      .select(ENQUIRY_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(range.from, range.to);

    if (error) {
      logFailure("enquiries", error);
      return UNAVAILABLE;
    }

    return mapPage("enquiries", data, count, mapAdminEnquiryRow);
  } catch (error) {
    logFailure("enquiries", error);
    return UNAVAILABLE;
  }
}

export async function listConsultations(
  page: Page
): Promise<PortalResult<PageOf<AdminConsultationRow>>> {
  await requireAdmin();

  const range = getPageRange(page);
  if (!range) return UNAVAILABLE;

  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return UNAVAILABLE;

    const { data, error, count } = await supabase
      .from("consultation_requests")
      .select(CONSULTATION_COLUMNS, { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(range.from, range.to);

    if (error) {
      logFailure("consultations", error);
      return UNAVAILABLE;
    }

    return mapPage(
      "consultations",
      data,
      count,
      mapAdminConsultationRow
    );
  } catch (error) {
    logFailure("consultations", error);
    return UNAVAILABLE;
  }
}

async function updateStatus(
  table: "enquiries" | "consultation_requests",
  id: string,
  status: EnquiryStatus | ConsultationStatus
): Promise<StatusUpdateResult> {
  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return "unavailable";

    const { data, error } = await supabase
      .from(table)
      .update({ status })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) {
      logFailure(`${table} status update`, error);

      return errorCode(error) === "23514"
        ? "invalid"
        : "unavailable";
    }

    if (data === null) return "not_found";

    if (
      !data ||
      !isValidRecordId(data.id) ||
      data.id.toLowerCase() !== id.toLowerCase()
    ) {
      logFailure(`${table} status update`, { code: "invalid_data" });
      return "unavailable";
    }

    return "ok";
  } catch (error) {
    logFailure(`${table} status update`, error);
    return "unavailable";
  }
}

export async function setEnquiryStatus(
  id: string,
  status: EnquiryStatus
): Promise<StatusUpdateResult> {
  await requireAdmin();

  if (!isValidRecordId(id) || !isEnquiryStatus(status)) {
    return "invalid";
  }

  return updateStatus("enquiries", id, status);
}

export async function setConsultationStatus(
  id: string,
  status: ConsultationStatus
): Promise<StatusUpdateResult> {
  await requireAdmin();

  if (!isValidRecordId(id) || !isConsultationStatus(status)) {
    return "invalid";
  }

  return updateStatus("consultation_requests", id, status);
}
