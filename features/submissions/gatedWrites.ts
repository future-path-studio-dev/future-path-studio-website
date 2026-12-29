import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { gateSubject, type PayloadField } from "./gateToken";
import { isSubmissionPermit, type SubmissionPermit } from "./permit";

// The ONLY way public submissions reach the database (S1/S2, database side).
// Each function: checks the permit is for its action, reads the caller's
// identity from the SAME Supabase client that will run the RPC, mints the
// gate token bound to that identity and the exact values, and calls the
// submit_* RPC. RLS refuses any other insert into enquiries or
// consultation_requests by anon/authenticated (migration 20261229000000).
//
// Callers (the submission stores, PR #40) pass the visitor's cookie client
// from createSupabaseServerClient(), never a service-role client, and values
// that have already been validated and trimmed. Every function throws
// SubmissionWriteError on failure; its `code` is safe to log (no values).
//
// The payload arrays below MUST list the RPC arguments in the same order and
// with the same NULL handling as the SQL in the migration; the integration
// test checks this against a real database.

export class SubmissionWriteError extends Error {
  constructor(
    /** "permit" | "identity" | a PostgreSQL / PostgREST error code (e.g. 42501, 22023, 23514) */
    readonly code: string,
  ) {
    super(`Submission write failed (${code})`);
    this.name = "SubmissionWriteError";
  }
}

export type ContactEnquiryInput = {
  firstName: string;
  lastName: string;
  email: string;
  subject: string;
  message: string;
};

export type ConsultationRequestInput = {
  /** services.id of a published service, resolved on the server. */
  serviceId: string;
  firstName: string;
  lastName: string;
  email: string;
  /** NULL when not provided (not an empty string). */
  phone: string | null;
  /** YYYY-MM-DD. */
  preferredDate: string;
  /** NULL when not provided (not an empty string). */
  message: string | null;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

async function subjectOf(supabase: SupabaseClient): Promise<string> {
  // getClaims() verifies the session JWT; the RPC sends that same token, so
  // auth.uid() in the database is this sub. No session -> "anon".
  const { data, error } = await supabase.auth.getClaims();
  if (error) throw new SubmissionWriteError("identity");
  const sub = data?.claims?.sub;
  try {
    return gateSubject(typeof sub === "string" ? sub : null);
  } catch {
    throw new SubmissionWriteError("identity");
  }
}

function checkPermit(permit: SubmissionPermit, action: SubmissionPermit["action"]) {
  if (!isSubmissionPermit(permit) || permit.action !== action) throw new SubmissionWriteError("permit");
}

async function callRpc(supabase: SupabaseClient, fn: string, args: Record<string, unknown>) {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw new SubmissionWriteError(typeof error.code === "string" && error.code ? error.code : "unknown");
}

export async function submitContactEnquiry(
  supabase: SupabaseClient,
  permit: SubmissionPermit,
  input: ContactEnquiryInput,
): Promise<void> {
  checkPermit(permit, "contact");
  const payload: PayloadField[] = [input.firstName, input.lastName, input.email, input.subject, input.message];
  const gate = permit.mint({ subject: await subjectOf(supabase), payload });
  await callRpc(supabase, "submit_contact_enquiry", {
    p_gate: gate,
    p_first_name: input.firstName,
    p_last_name: input.lastName,
    p_email: input.email,
    p_subject: input.subject,
    p_message: input.message,
  });
}

export async function submitConsultationRequest(
  supabase: SupabaseClient,
  permit: SubmissionPermit,
  input: ConsultationRequestInput,
): Promise<void> {
  checkPermit(permit, "booking");
  if (!DATE_PATTERN.test(input.preferredDate)) throw new SubmissionWriteError("22007");
  const serviceId = input.serviceId.toLowerCase();
  const payload: PayloadField[] = [
    serviceId,
    input.firstName,
    input.lastName,
    input.email,
    input.phone,
    input.preferredDate,
    input.message,
  ];
  const gate = permit.mint({ subject: await subjectOf(supabase), payload });
  await callRpc(supabase, "submit_consultation_request", {
    p_gate: gate,
    p_service_id: serviceId,
    p_first_name: input.firstName,
    p_last_name: input.lastName,
    p_email: input.email,
    p_phone: input.phone,
    p_preferred_date: input.preferredDate,
    p_message: input.message,
  });
}

/** Signed-in clients only (the RPC is not executable by anon). */
export async function submitResourceEnquiry(
  supabase: SupabaseClient,
  permit: SubmissionPermit,
  resourceSlug: string,
): Promise<void> {
  checkPermit(permit, "resource_enquiry");
  const subject = await subjectOf(supabase);
  if (subject === "anon") throw new SubmissionWriteError("identity");
  const gate = permit.mint({ subject, payload: [resourceSlug] });
  await callRpc(supabase, "submit_resource_enquiry", { p_gate: gate, p_resource_slug: resourceSlug });
}
