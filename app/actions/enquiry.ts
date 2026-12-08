
"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { enquirySchema } from "@/lib/validation/enquiry";

export async function submitEnquiry(formData: unknown) {
  const validation = enquirySchema.safeParse(formData);

  if (!validation.success) {
    return {
      success: false,
      error: "Please check your details and try again.",
      details: validation.error.flatten().fieldErrors,
    };
  }

  const supabase = await createSupabaseServerClient();

  const { error } = await supabase
    .from("enquiries")
    .insert({
      first_name: validation.data.first_name,
      last_name: validation.data.last_name,
      email: validation.data.email,
      subject: validation.data.subject,
      message: validation.data.message,
      source: "contact_page",
    });

  if (error) {
    console.error("Enquiry submission failed:", error.message);

    return {
      success: false,
      error: "Your enquiry could not be submitted. Please try again.",
    };
  }

  return {
    success: true,
    message: "Your enquiry has been submitted successfully.",
  };
}
