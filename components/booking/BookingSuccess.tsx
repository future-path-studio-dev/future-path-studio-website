"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { BookingSummary } from "@/features/consultations/types";
import { formatBookingDate } from "@/features/consultations/validation";

// Confirmation state. Rendered only after submitConsultation returns
// { status: "success" }, i.e. the consultation store confirmed the request
// was saved. Styled to match components/contact/ContactSuccess.tsx.
export default function BookingSuccess({ summary }: { summary: BookingSummary }) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <section
      aria-labelledby="booking-success-heading"
      className="flex flex-col items-center gap-[18px] rounded-fps-large border border-border bg-surface px-5 py-10 text-center shadow-[0_6px_18px_rgba(15,36,56,0.1)] min-[600px]:px-9 min-[600px]:py-[52px]"
    >
      <span
        aria-hidden="true"
        className="grid size-[76px] place-items-center rounded-full bg-brand-secondary text-[34px]/[normal] font-bold text-white"
      >
        ✓
      </span>
      <p className="text-[13px]/[normal] font-semibold tracking-[1px] text-brand-accent">REQUEST RECEIVED</p>
      <h2
        id="booking-success-heading"
        ref={headingRef}
        tabIndex={-1}
        className="text-[26px]/[normal] font-bold text-foreground outline-none min-[600px]:text-[32px]/[normal]"
      >
        Thank you for your consultation request
      </h2>
      <p className="max-w-[520px] text-[17px]/[normal] text-muted">
        We’ve received your request. Your consultation is not confirmed yet — we’ll contact you to
        arrange a time.
      </p>

      <dl className="grid w-full max-w-[560px] gap-3 rounded-[10px] bg-alternate px-6 py-[18px] text-left min-[600px]:grid-cols-[auto_1fr] min-[600px]:gap-x-6">
        <dt className="text-sm/[normal] font-semibold text-foreground">Service</dt>
        <dd className="text-sm/[normal] text-muted">{summary.serviceName}</dd>
        <dt className="text-sm/[normal] font-semibold text-foreground">Preferred date</dt>
        <dd className="text-sm/[normal] text-muted">{formatBookingDate(summary.preferredDate)}</dd>
        <dt className="text-sm/[normal] font-semibold text-foreground">We’ll reply to</dt>
        <dd className="text-sm/[normal] break-words text-muted">{summary.email}</dd>
      </dl>

      <div className="flex flex-wrap justify-center gap-3.5">
        <Link
          href="/"
          className="flex h-[52px] w-[200px] items-center justify-center rounded-fps-medium bg-brand-primary text-base/[normal] font-semibold text-white hover:bg-brand-hover"
        >
          Return Home
        </Link>
        <Link
          href="/services"
          className="flex items-center rounded-fps-medium border border-brand-primary bg-surface px-[26px] py-[14px] text-base/[normal] font-semibold text-brand-primary hover:bg-alternate"
        >
          Explore Services
        </Link>
      </div>
    </section>
  );
}
