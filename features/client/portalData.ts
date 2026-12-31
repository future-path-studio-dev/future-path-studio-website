import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sampleClientPortalData } from "./sampleData";
import type {
  ClientConsultation,
  ClientEnquiry,
  ClientPortalData,
  ClientProfile,
  ClientSavedResource,
  ConsultationStatus,
  EnquiryStatus,
  PortalResult,
} from "./types";

// Client portal data (W5-U2, Utsab). Every read follows docs/DATA_CONTRACT.md
// section 9:
//   - requireUser() first, then the signed-in user's own cookie client, so RLS
//     applies and an administrator visiting /client still only sees their rows.
//   - explicit ownership filters (.eq("user_id", user.id)) in addition to RLS.
//   - a failed query is "unavailable", never an empty list.
//   - errors are logged as a code only (no messages, emails or row contents).

const ENQUIRY_SOURCES: readonly ClientEnquiry["source"][] = ["contact_page", "resource"];
const ENQUIRY_STATUSES: readonly EnquiryStatus[] = ["new", "in_progress", "resolved"];
const CONSULTATION_STATUSES: readonly ConsultationStatus[] = ["pending", "confirmed", "completed", "cancelled"];

const UNAVAILABLE = { status: "unavailable" } as const;

function errorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && code) return code;
  }
  return "unknown";
}

function logFailure(area: string, error: unknown) {
  console.error(`client portal ${area} failed`, errorCode(error));
}

/** Explicit local demo mode: requires BOTH development and the opt-in flag. */
export function isPortalDemoMode(): boolean {
  return process.env.NODE_ENV === "development" && process.env.PORTAL_DEMO_MODE === "true";
}

export function unavailablePortalData(): ClientPortalData {
  return {
    source: "live",
    profile: UNAVAILABLE,
    enquiries: UNAVAILABLE,
    consultations: UNAVAILABLE,
    savedResources: UNAVAILABLE,
  };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function rowObject(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) return value.length > 0 ? rowObject(value[0]) : null;
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return null;
}

export function mapProfileRow(row: unknown): ClientProfile | null | "invalid" {
  if (row === null || row === undefined) return null;
  const data = rowObject(row);
  if (!data) return "invalid";
  return {
    firstName: text(data.first_name),
    lastName: text(data.last_name),
    email: text(data.email),
    organisation: text(data.organisation),
  };
}

export function mapEnquiryRow(row: unknown): ClientEnquiry | "invalid" {
  const data = rowObject(row);
  if (!data) return "invalid";
  const source = data.source;
  const status = data.status;
  const id = data.id;
  const subject = data.subject;
  const message = data.message;
  const createdAt = data.created_at;
  if (
    typeof id !== "string" ||
    typeof subject !== "string" ||
    typeof message !== "string" ||
    typeof createdAt !== "string" ||
    !ENQUIRY_SOURCES.includes(source as ClientEnquiry["source"]) ||
    !ENQUIRY_STATUSES.includes(status as EnquiryStatus)
  ) {
    return "invalid";
  }
  return {
    id,
    source: source as ClientEnquiry["source"],
    subject,
    message,
    resourceSlug: nullableText(data.resource_slug),
    resourceTitle: nullableText(data.resource_title),
    status: status as EnquiryStatus,
    createdAt,
  };
}

export function mapConsultationRow(row: unknown): ClientConsultation | "invalid" {
  const data = rowObject(row);
  if (!data) return "invalid";
  const id = data.id;
  const status = data.status;
  const createdAt = data.created_at;
  if (
    typeof id !== "string" ||
    typeof createdAt !== "string" ||
    !CONSULTATION_STATUSES.includes(status as ConsultationStatus)
  ) {
    return "invalid";
  }
  const service = rowObject(data.services);
  return {
    id,
    serviceName: service ? nullableText(service.title) : null,
    preferredDate: nullableText(data.preferred_date),
    phone: nullableText(data.phone),
    message: nullableText(data.message),
    status: status as ConsultationStatus,
    createdAt,
  };
}

export function mapSavedResourceRow(row: unknown): ClientSavedResource | "invalid" {
  const data = rowObject(row);
  if (!data) return "invalid";
  const id = data.id;
  const createdAt = data.created_at;
  if (typeof id !== "string" || typeof createdAt !== "string") return "invalid";
  // RLS hides unpublished resources from clients, so the embedded row is null
  // and only the neutral "no longer available" entry is shown (no title, slug
  // or category is exposed).
  const resource = rowObject(data.resources);
  return {
    id,
    resourceSlug: resource ? nullableText(resource.slug) : null,
    title: resource ? nullableText(resource.title) : null,
    category: resource ? nullableText(resource.category) : null,
    savedAt: createdAt,
  };
}

async function loadProfile(
  supabase: SupabaseClient,
  userId: string,
): Promise<PortalResult<ClientProfile | null>> {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("first_name, last_name, email, organisation")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      logFailure("profile", error);
      return UNAVAILABLE;
    }
    const profile = mapProfileRow(data);
    if (profile === "invalid") {
      logFailure("profile", { code: "invalid_data" });
      return UNAVAILABLE;
    }
    return { status: "ok", data: profile };
  } catch (error) {
    logFailure("profile", error);
    return UNAVAILABLE;
  }
}

async function loadEnquiries(
  supabase: SupabaseClient,
  userId: string,
): Promise<PortalResult<ClientEnquiry[]>> {
  try {
    const { data, error } = await supabase
      .from("enquiries")
      .select("id, source, subject, message, resource_slug, resource_title, status, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      logFailure("enquiries", error);
      return UNAVAILABLE;
    }
    if (!Array.isArray(data)) {
      logFailure("enquiries", { code: "invalid_data" });
      return UNAVAILABLE;
    }
    const rows: ClientEnquiry[] = [];
    for (const row of data) {
      const mapped = mapEnquiryRow(row);
      if (mapped === "invalid") {
        logFailure("enquiries", { code: "invalid_data" });
        return UNAVAILABLE;
      }
      rows.push(mapped);
    }
    return { status: "ok", data: rows };
  } catch (error) {
    logFailure("enquiries", error);
    return UNAVAILABLE;
  }
}

async function loadConsultations(
  supabase: SupabaseClient,
  userId: string,
): Promise<PortalResult<ClientConsultation[]>> {
  try {
    const { data, error } = await supabase
      .from("consultation_requests")
      .select("id, phone, preferred_date, message, status, created_at, services(title)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      logFailure("consultations", error);
      return UNAVAILABLE;
    }
    if (!Array.isArray(data)) {
      logFailure("consultations", { code: "invalid_data" });
      return UNAVAILABLE;
    }
    const rows: ClientConsultation[] = [];
    for (const row of data) {
      const mapped = mapConsultationRow(row);
      if (mapped === "invalid") {
        logFailure("consultations", { code: "invalid_data" });
        return UNAVAILABLE;
      }
      rows.push(mapped);
    }
    return { status: "ok", data: rows };
  } catch (error) {
    logFailure("consultations", error);
    return UNAVAILABLE;
  }
}

async function loadSavedResources(
  supabase: SupabaseClient,
  userId: string,
): Promise<PortalResult<ClientSavedResource[]>> {
  try {
    const { data, error } = await supabase
      .from("saved_resources")
      .select("id, created_at, resources(slug, title, category)")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      logFailure("saved resources", error);
      return UNAVAILABLE;
    }
    if (!Array.isArray(data)) {
      logFailure("saved resources", { code: "invalid_data" });
      return UNAVAILABLE;
    }
    const rows: ClientSavedResource[] = [];
    for (const row of data) {
      const mapped = mapSavedResourceRow(row);
      if (mapped === "invalid") {
        logFailure("saved resources", { code: "invalid_data" });
        return UNAVAILABLE;
      }
      rows.push(mapped);
    }
    return { status: "ok", data: rows };
  } catch (error) {
    logFailure("saved resources", error);
    return UNAVAILABLE;
  }
}

export async function getClientPortalData(): Promise<ClientPortalData> {
  const user = await requireUser();

  // Demo fixtures are only available in explicit local demo mode. Production
  // and preview builds always query the signed-in user's live rows.
  if (isPortalDemoMode()) return sampleClientPortalData;

  const supabase = await createSupabaseServerClient();
  if (!supabase) return unavailablePortalData();

  const [profile, enquiries, consultations, savedResources] = await Promise.all([
    loadProfile(supabase, user.id),
    loadEnquiries(supabase, user.id),
    loadConsultations(supabase, user.id),
    loadSavedResources(supabase, user.id),
  ]);

  return { source: "live", profile, enquiries, consultations, savedResources };
}
