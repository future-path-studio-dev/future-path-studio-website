import "server-only";
import type { SubmissionPermit } from "@/features/submissions/permit";
import type { EnquiryValues } from "./validation";

// Integration boundary for saving Contact enquiries.
//
// No backend is connected yet: the Supabase foundation (issue #6, W1.3) has not
// been delivered, so getEnquiryStore() returns null and submitEnquiry reports
// "unavailable" instead of pretending the message was sent.
//
// To connect a backend, implement EnquiryStore with submitContactEnquiry()
// from features/submissions/gatedWrites.ts (the database refuses direct
// inserts into public.enquiries; see docs/PUBLIC_SUBMISSION_SECURITY.md) and
// return it from getEnquiryStore() when its configuration is present.

export type EnquiryRecord = EnquiryValues & {
  source: "contact-page";
};

export interface EnquiryStore {
  /**
   * Persist the enquiry through the database submission gate, using the
   * single-use permit from guardAction("contact"). Throw if it could not be saved.
   */
  save(enquiry: EnquiryRecord, permit: SubmissionPermit): Promise<void>;
}

export function getEnquiryStore(): EnquiryStore | null {
  return null;
}
