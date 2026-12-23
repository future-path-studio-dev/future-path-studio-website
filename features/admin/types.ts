export const ENQUIRY_STATUSES = [
  "new",
  "in_progress",
  "resolved",
] as const;

export const CONSULTATION_STATUSES = [
  "pending",
  "confirmed",
  "completed",
  "cancelled",
] as const;

export type EnquiryStatus =
  (typeof ENQUIRY_STATUSES)[number];

export type ConsultationStatus =
  (typeof CONSULTATION_STATUSES)[number];

export type AdminEnquiry = {
  id: string;
  user_id: string | null;
  resource_id: string | null;
  resource_slug: string | null;
  resource_title: string | null;
  source: "contact_page" | "resource";
  first_name: string;
  last_name: string;
  email: string;
  subject: string;
  message: string;
  status: EnquiryStatus;
  created_at: string;
};

export type AdminConsultationRequest = {
  id: string;
  user_id: string | null;
  service_id: string | null;
  first_name: string;
  last_name: string;
  email: string;
  phone: string | null;
  preferred_date: string | null;
  message: string | null;
  status: ConsultationStatus;
  created_at: string;
};
