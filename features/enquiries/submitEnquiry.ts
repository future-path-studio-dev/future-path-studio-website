
"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { enquirySchema } from "@/lib/validation/enquiry";
import {
  readEnquiry,
  validateEnquiry,
  trimEnquiry,
} from "@/features/enquiries/validation";
import type { EnquiryResult } from "@/features/enquiries/types";

export async function submitEnquiry(
  _previousState: EnquiryResult,
  formData: FormData
): Promise<EnquiryResult> {
  // Read the submitted form values
  const values = readEnquiry(formData);

  // Validate using the same rules as the contact form
  const errors = validateEnquiry(values);

  if (Object.keys(errors).length > 0) {
    return {
      status: "invalid",
      errors,
      values,
    };
  }

  // Remove unnecessary spaces
  const cleanValues = trimEnquiry(values);

  // Validate again against the database input schema
  const validation = enquirySchema.safeParse({
    first_name: cleanValues.firstName,
    last_name: cleanValues.lastName,
    email: cleanValues.email,
    subject: cleanValues.subject,
    message: cleanValues.message,
  });

  if (!validation.success) {
    return {
      status: "invalid",
      errors: validateEnquiry(cleanValues),
      values: cleanValues,
    };
  }

  try {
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
        status: "error",
        values: cleanValues,
      };
    }

    return {
      status: "success",
    };
  } catch (error) {
    console.error("Enquiry submission error:", error);

    return {
      status: "error",
      values: cleanValues,
    };
  }
}
