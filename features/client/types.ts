// Client portal data shapes (W5, Utsab). They follow the Supabase tables in
// supabase/migrations/20261127000000_initial_schema.sql (PR #17):
// enquiries, consultation_requests, saved_resources + resources, profiles.

export type EnquiryStatus = "new" | "in_progress" | "resolved";
export type ConsultationStatus = "pending" | "confirmed" | "completed" | "cancelled";

export type ClientEnquiry = {
  id: string;
  source: "contact_page" | "resource";
  subject: string;
  message: string;
  /** Title of the resource the enquiry is about, when source is "resource". */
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
  message: string | null;
  status: ConsultationStatus;
  /** ISO timestamp. */
  createdAt: string;
};

export type ClientSavedResource = {
  id: string;
  resourceSlug: string;
  title: string;
  category: string;
  /** ISO timestamp. */
  savedAt: string;
};

export type ClientProfile = {
  firstName: string;
  lastName: string;
  email: string;
  organisation: string;
};

export type ClientPortalData = {
  /**
   * "live": loaded from Supabase for the signed-in user.
   * "sample": made-up data for local development only.
   * "unavailable": no backend is connected yet.
   */
  source: "live" | "sample" | "unavailable";
  profile: ClientProfile | null;
  enquiries: ClientEnquiry[];
  consultations: ClientConsultation[];
  savedResources: ClientSavedResource[];
};
