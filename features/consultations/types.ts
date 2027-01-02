import type { BookingErrors, BookingValues } from "./validation";

export type BookingSummary = {
  serviceName: string;
  preferredDate: string;
  email: string;
};

export type BookingResult =
  | { status: "idle" }
  | { status: "invalid"; errors: BookingErrors; values: BookingValues }
  | { status: "unavailable"; values: BookingValues }
  | { status: "error"; values: BookingValues }
  | { status: "success"; summary: BookingSummary };

export const initialBookingResult: BookingResult = { status: "idle" };
