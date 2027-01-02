"use server";

import { getService } from "@/features/services/services";
import { getConsultationStore } from "./store";
import type { BookingResult } from "./types";
import { readBooking, trimBooking, validateBooking } from "./validation";

// Server Action behind the consultation booking form. It re-validates every
// field (the browser checks are only for convenience) and only reports
// success after the consultation store has actually saved the request.
export async function submitConsultation(
  _previous: BookingResult,
  formData: FormData,
): Promise<BookingResult> {
  const values = readBooking(formData);
  const errors = validateBooking(values);
  if (Object.keys(errors).length > 0) {
    return { status: "invalid", errors, values };
  }

  const store = getConsultationStore();
  if (!store) {
    return { status: "unavailable", values };
  }

  const clean = trimBooking(values);
  try {
    await store.save({
      serviceSlug: clean.service,
      firstName: clean.firstName,
      lastName: clean.lastName,
      email: clean.email,
      phone: clean.phone,
      preferredDate: clean.preferredDate,
      message: clean.message,
    });
  } catch (error) {
    console.error("Failed to save consultation request", error);
    return { status: "error", values };
  }

  return {
    status: "success",
    summary: {
      serviceName: getService(clean.service)?.name ?? clean.service,
      preferredDate: clean.preferredDate,
      email: clean.email,
    },
  };
}
