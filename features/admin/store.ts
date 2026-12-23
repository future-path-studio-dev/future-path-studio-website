import "server-only";

import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type {
  AdminEnquiry,
  AdminConsultationRequest,
} from "./types";

import {
  isValidRecordId,
  isEnquiryStatus,
  isConsultationStatus,
} from "./validation";

async function getAdminClient() {
  const supabase = await createSupabaseServerClient();

  if (!supabase) {
    throw new Error("Database is unavailable.");
  }

  return supabase;
}

function getPageRange(page: number, pageSize: number) {
  if (
    !Number.isSafeInteger(page) ||
    page < 1 ||
    !Number.isSafeInteger(pageSize) ||
    pageSize < 1 ||
    pageSize > 100
  ) {
    throw new Error("Invalid pagination.");
  }

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  if (!Number.isSafeInteger(to)) {
    throw new Error("Invalid pagination.");
  }

  return { from, to };
}

export async function listAdminEnquiries(
  page = 1,
  pageSize = 50
): Promise<{ items: AdminEnquiry[]; total: number }> {
  await requireAdmin();

  const { from, to } = getPageRange(page, pageSize);
  const supabase = await getAdminClient();

  const { data, error, count } = await supabase
    .from("enquiries")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error || !data || count === null) {
    throw new Error("Could not load enquiries.");
  }

  return {
    items: data as AdminEnquiry[],
    total: count,
  };
}

export async function listAdminConsultations(
  page = 1,
  pageSize = 50
): Promise<{
  items: AdminConsultationRequest[];
  total: number;
}> {
  await requireAdmin();

  const { from, to } = getPageRange(page, pageSize);
  const supabase = await getAdminClient();

  const { data, error, count } = await supabase
    .from("consultation_requests")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(from, to);

  if (error || !data || count === null) {
    throw new Error("Could not load consultation requests.");
  }

  return {
    items: data as AdminConsultationRequest[],
    total: count,
  };
}

export async function updateEnquiryStatus(
  id: string,
  status: unknown
): Promise<void> {
  await requireAdmin();

  if (!isValidRecordId(id) || !isEnquiryStatus(status)) {
    throw new Error("Invalid enquiry ID or status.");
  }

  const supabase = await getAdminClient();

  const { data, error } = await supabase
    .from("enquiries")
    .update({ status })
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    throw new Error("Could not update enquiry status.");
  }
}

export async function updateConsultationStatus(
  id: string,
  status: unknown
): Promise<void> {
  await requireAdmin();

  if (!isValidRecordId(id) || !isConsultationStatus(status)) {
    throw new Error("Invalid consultation ID or status.");
  }

  const supabase = await getAdminClient();

  const { data, error } = await supabase
    .from("consultation_requests")
    .update({ status })
    .eq("id", id)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    throw new Error("Could not update consultation status.");
  }
}
