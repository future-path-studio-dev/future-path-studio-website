import "server-only";

import { getSupabaseConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { EnquiryValues } from "./validation";

export type EnquiryRecord = EnquiryValues & {
  source: "contact-page";
};

export interface EnquiryStore {
  save(enquiry: EnquiryRecord): Promise<void>;
}

export function getEnquiryStore(): EnquiryStore | null {
  if (!getSupabaseConfig()) return null;

  return {
    async save(enquiry) {
      const supabase = await createSupabaseServerClient();
      if (!supabase) throw new Error("Supabase is not configured.");

      const { error } = await supabase.from("enquiries").insert({
        source: "contact_page",
        first_name: enquiry.firstName,
        last_name: enquiry.lastName,
        email: enquiry.email,
        subject: enquiry.subject,
        message: enquiry.message,
      });

      if (error) throw error;
    },
  };
}
