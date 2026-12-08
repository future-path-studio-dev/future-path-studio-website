import { supabase } from "./client";

export async function getPublishedResources() {
  const { data, error } = await supabase
    .from("resources")
    .select("*")
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching resources:", error.message);
    return { data: null, error: error.message };
  }

  return { data, error: null };
}