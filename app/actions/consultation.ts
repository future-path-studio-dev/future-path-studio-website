
"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { consultationSchema } from "@/lib/validation/enquiry";

export async function submitConsultation(formData: unknown) {
  const validation = consultationSchema.safeParse(formData);

  if (!validation.success) {
    return {
      success: false,
      error: "Please check your details and try again.",
      details: validation.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();

  const { error } = await supabase
    .from("consultation_requests")
    .insert({
      first_name: validation.data.first_name,
      last_name: validation.data.last_name,
      email: validation.data.email,
      message: validation.data.message,
    });

  if (error) {
    console.error("Consultation submission failed:", error.message);

    return {
      success: false,
      error: "Your consultation request could not be submitted. Please try again.",
    };
  }

  return {
    success: true,
    message: "Your consultation request has been submitted successfully.",
  };
}
