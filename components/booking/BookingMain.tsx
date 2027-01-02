"use client";

import { useCallback, useState } from "react";
import type { BookingSummary } from "@/features/consultations/types";
import BookingForm from "./BookingForm";
import BookingSuccess from "./BookingSuccess";
import WhatToExpect from "./WhatToExpect";

// Booking page body: information card + form on desktop (stacked on mobile).
// After a confirmed submission both cards are replaced by the confirmation.
export default function BookingMain({ initialService, today }: { initialService?: string; today: string }) {
  const [summary, setSummary] = useState<BookingSummary | null>(null);
  const handleSuccess = useCallback((next: BookingSummary) => setSummary(next), []);

  return (
    <div className="fps-container pb-7 min-[600px]:pb-14">
      {summary ? (
        <BookingSuccess summary={summary} />
      ) : (
        <div className="grid items-start gap-4 min-[600px]:gap-10 min-[1024px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <WhatToExpect />
          <BookingForm initialService={initialService} today={today} onSuccess={handleSuccess} />
        </div>
      )}
    </div>
  );
}
