// Client portal data shapes (W5, Utsab). They follow the Supabase tables in
// supabase/migrations/20261127000000_initial_schema.sql (PR #17) and the
// approved data contract (W5-B2, docs/DATA_CONTRACT.md section 9):
// enquiries, consultation_requests, saved_resources + resources, profiles.

export type EnquiryStatus = "new" | "in_progress" | "resolved";
export type ConsultationStatus = "pending" | "confirmed" | "completed" | "cancelled";

export type ClientEnquiry = {
  id: string;
  source: "contact_page" | "resource";
  subject: string;
  message: string;
  /** Slug of the resource the enquiry is about, when source is "resource". */
  resourceSlug: string | null;
  /** Title stored on the enquiry (a historical copy), when source is "resource". */
  resourceTitle: string | null;
  status: EnquiryStatus;
  /** ISO timestamp. */
  createdAt: string;
};

export type ClientConsultation = {
  id: string;
  serviceName: string | null;
  /** YYYY-MM-DD, or null if none was given. */
  preferredDate: string | null;
  phone: string | null;
  message: string | null;
  status: ConsultationStatus;
  /** ISO timestamp. */
  createdAt: string;
};

export type ClientSavedResource = {
  id: string;
  /** Null when the resource is unpublished or no longer visible to clients. */
  resourceSlug: string | null;
  /** Null when the resource is unpublished or no longer visible to clients. */
  title: string | null;
  /** Database category slug, or null when the resource is no longer available. */
  category: string | null;
  /** ISO timestamp. */
  savedAt: string;
};

export type ClientProfile = {
  firstName: string;
  lastName: string;
  email: string;
  organisation: string;
};

/**
 * A single portal query result (docs/DATA_CONTRACT.md section 9).
 * "ok" may legitimately contain an empty list or a null profile.
 * "unavailable" means the read failed or Supabase is not configured; it must
 * never be rendered as an empty list.
 */
export type PortalResult<T> = { status: "ok"; data: T } | { status: "unavailable" };

export type ClientPortalData = {
  /**
   * "live": loaded from Supabase through the signed-in user's own session.
   * "sample": made-up data for explicit local demo mode only.
   */
  source: "live" | "sample";
  profile: PortalResult<ClientProfile | null>;
  enquiries: PortalResult<ClientEnquiry[]>;
  consultations: PortalResult<ClientConsultation[]>;
  savedResources: PortalResult<ClientSavedResource[]>;
};
