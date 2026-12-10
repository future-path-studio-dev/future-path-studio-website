import "server-only";

import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type EnquiryStatus = "new" | "in_progress" | "resolved";

export type AdminEnquiry = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  subject: string;
  message: string;
  status: EnquiryStatus;
  created_at: string;
};

export async function getAdminEnquiries(): Promise<AdminEnquiry[]> {
  await requireAdmin();

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase
    .from("enquiries")
    .select("id, first_name, last_name, email, subject, message, status, created_at")
    .order("created_at", { ascending: false });

  if (error) throw error;

  return (data ?? []) as AdminEnquiry[];
}

export async function updateEnquiryStatus(
  enquiryId: string,
  status: EnquiryStatus,
): Promise<void> {
  await requireAdmin();

  if (!["new", "in_progress", "resolved"].includes(status)) {
    throw new Error("Invalid enquiry status.");
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const { error } = await supabase
    .from("enquiries")
    .update({ status })
    .eq("id", enquiryId);

  if (error) throw error;
}
