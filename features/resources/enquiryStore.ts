import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ResourceEnquiryRecord = {
  resourceSlug: string;
  resourceTitle: string;
  createdAt: string;
};

export interface ResourceEnquiryStore {
  save(record: ResourceEnquiryRecord): Promise<void>;
}

export function getResourceEnquiryStore(): ResourceEnquiryStore | null {
  return {
    async save(record) {
      const supabase = await createSupabaseServerClient();
      if (!supabase) throw new Error("Supabase is not configured.");

      const { error } = await supabase.from("enquiries").insert({
        source: "resource",
        resource_slug: record.resourceSlug,
      });

      if (error) throw error;
    },
  };
}
