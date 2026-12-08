import { supabase } from "./client";

export async function getPublishedServices() {
  const { data, error } = await supabase
    .from("services")
    .select("*")
    .eq("is_published", true)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error fetching services:", error.message);
    return { data: null, error: error.message };
  }

  return { data, error: null };
}