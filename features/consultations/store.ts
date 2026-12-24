import "server-only";

import { getSupabaseConfig } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ConsultationRecord = {
  serviceSlug: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  preferredDate: string;
  message: string;
};

export interface ConsultationStore {
  save(request: ConsultationRecord): Promise<void>;
}

export function getConsultationStore(): ConsultationStore | null {
  if (!getSupabaseConfig()) return null;

  return {
    async save(request) {
      const supabase = await createSupabaseServerClient();
      if (!supabase) throw new Error("Supabase is not configured.");

      const { data: service, error: serviceError } = await supabase
        .from("services")
        .select("id")
        .eq("slug", request.serviceSlug)
        .eq("is_published", true)
        .maybeSingle();

      if (serviceError) throw serviceError;
      if (!service?.id) throw new Error("The selected service is not available.");

      const { error } = await supabase.from("consultation_requests").insert({
        service_id: service.id,
        first_name: request.firstName,
        last_name: request.lastName,
        email: request.email,
        phone: request.phone || null,
        preferred_date: request.preferredDate,
        message: request.message || null,
      });

      if (error) throw error;
    },
  };
}
