
import "server-only";

import { requireAdmin } from "@/features/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AdminResource = {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  category: string;
  resource_type: string | null;
  is_published: boolean;
  meta: string | null;
  featured: boolean;
  sections: unknown;
  preview_slot: boolean;
  created_at: string;
};

export type ResourceInput = {
  title: string;
  slug: string;
  description: string;
  category: string;
  resource_type: string;
  meta: string;
  is_published: boolean;
  featured: boolean;
  sections: unknown;
  preview_slot: boolean;
};

export async function getAdminResources(): Promise<AdminResource[]> {
  await requireAdmin();

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  const { data, error } = await supabase
    .from("resources")
    .select("*")
    .order("created_at", { ascending: false });

  if (error) throw error;

  return (data ?? []) as AdminResource[];
}

export async function createAdminResource(
  resource: ResourceInput,
): Promise<void> {
  await requireAdmin();

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  if (resource.featured) {
    const { error: unfeatureError } = await supabase
      .from("resources")
      .update({ featured: false })
      .eq("featured", true);

    if (unfeatureError) throw unfeatureError;
  }

  const { error } = await supabase.from("resources").insert({
    title: resource.title,
    slug: resource.slug,
    description: resource.description,
    category: resource.category,
    resource_type: resource.resource_type,
    meta: resource.meta,
    is_published: resource.is_published,
    featured: resource.featured,
    sections: resource.sections,
    preview_slot: resource.preview_slot,
  });

  if (error) throw error;
}

export async function updateAdminResource(
  id: string,
  resource: ResourceInput,
): Promise<void> {
  await requireAdmin();

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");

  if (resource.featured) {
    const { error: unfeatureError } = await supabase
      .from("resources")
      .update({ featured: false })
      .eq("featured", true)
      .neq("id", id);

    if (unfeatureError) throw unfeatureError;
  }

  const { error } = await supabase
    .from("resources")
    .update({
      title: resource.title,
      slug: resource.slug,
      description: resource.description,
      category: resource.category,
      resource_type: resource.resource_type,
      meta: resource.meta,
      is_published: resource.is_published,
      featured: resource.featured,
      sections: resource.sections,
      preview_slot: resource.preview_slot,
    })
    .eq("id", id);

  if (error) throw error;
}
