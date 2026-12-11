import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import BookingMain from "@/components/booking/BookingMain";
import { isKnownService, todayInSydney } from "@/features/consultations/validation";

export const metadata: Metadata = {
  title: "Book a Consultation | The Future Path Studio",
  description:
    "Request a consultation with The Future Path Studio. Choose a service and a preferred date and we will contact you to confirm a time.",
};

type SearchParams = PageProps<"/book-consultation">["searchParams"];

// Reads the request (service in the URL, today's date), so it renders at
// request time inside <Suspense>. The hero above stays in the static shell.
async function BookingSection({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const { service } = await searchParams;
  const requested = typeof service === "string" ? service : "";
  const initialService = isKnownService(requested) ? requested : "";

  return <BookingMain initialService={initialService} today={todayInSydney()} />;
}

function BookingFallback() {
  return (
    <div className="fps-container pb-7 min-[600px]:pb-14" aria-busy="true">
      <div className="grid items-start gap-4 min-[600px]:gap-10 min-[1024px]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="h-[320px] animate-pulse rounded-fps-large border border-border bg-surface motion-reduce:animate-none" />
        <div className="h-[640px] animate-pulse rounded-fps-large border border-border bg-surface motion-reduce:animate-none" />
      </div>
      <p className="sr-only">Loading the booking form…</p>
    </div>
  );
}

// Consultation booking (W4, Utsab). /book-consultation?service=<slug>
// preselects a service, e.g. from a service detail page.
export default function BookConsultationPage({ searchParams }: PageProps<"/book-consultation">) {
  return (
    <main>
      <section
        aria-labelledby="booking-heading"
        className="fps-container flex flex-col items-center gap-2 pt-[26px] pb-5 text-center min-[600px]:gap-3.5 min-[600px]:pt-14 min-[600px]:pb-12"
      >
        <p className="text-[11px]/[normal] font-semibold text-brand-accent min-[600px]:text-[13px]/[normal] min-[600px]:tracking-[1px]">
          BOOK A CONSULTATION
        </p>
        <h1
          id="booking-heading"
          className="text-[26px]/[normal] font-bold text-balance text-foreground min-[600px]:text-[40px]/[normal]"
        >
          Let’s talk about your next step
        </h1>
        <p className="max-w-[720px] text-sm/[normal] text-muted min-[600px]:text-lg/[normal]">
          Choose a service and a preferred date. We’ll get back to you to confirm a time that works.
        </p>
      </section>
      <Suspense fallback={<BookingFallback />}>
        <BookingSection searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
