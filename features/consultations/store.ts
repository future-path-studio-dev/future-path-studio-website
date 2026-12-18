import "server-only";

// Integration boundary for saving consultation booking requests.
//
// No backend is connected yet: connecting the booking form to Supabase is
// Week 5 work (Binaya: "Integrate consultation booking with the database").
// Until then getConsultationStore() returns null and submitConsultation
// reports "unavailable" instead of pretending the request was saved.
//
// To connect it, implement ConsultationStore as an insert into
// public.consultation_requests (resolve serviceSlug to services.id on the
// server, and set user_id from the verified session if signed in) and return
// it from getConsultationStore() when its configuration is present.
// See docs/BOOKING_IMPLEMENTATION.md.

export type ConsultationRecord = {
  serviceSlug: string;
  firstName: string;
  lastName: string;
  email: string;
  /** Empty string when not provided; store as NULL. */
  phone: string;
  /** YYYY-MM-DD (Sydney). */
  preferredDate: string;
  /** Empty string when not provided; store as NULL. */
  message: string;
};

export interface ConsultationStore {
  /** Persist the booking request. Throw if it could not be saved. */
  save(request: ConsultationRecord): Promise<void>;
}

export function getConsultationStore(): ConsultationStore | null {
  return null;
}
