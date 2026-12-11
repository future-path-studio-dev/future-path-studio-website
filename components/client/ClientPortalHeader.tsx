import Link from "next/link";
import BrandMark from "@/components/layout/BrandMark";

// Slim top bar for the client portal (W5, Utsab). Replaces the public Navbar
// on /client pages. Sign out lives in the portal sidebar.
export default function ClientPortalHeader() {
  return (
    <header className="sticky top-0 z-50 bg-brand-dark text-white">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 min-[900px]:px-[clamp(32px,5vw,72px)]">
        <Link href="/client" className="flex min-w-0 items-center gap-3 rounded-lg">
          <BrandMark className="size-9" />
          <span className="truncate text-[11px]/[normal] font-bold min-[600px]:text-[13px]/[18px]">
            THE FUTURE PATH STUDIO
          </span>
          <span className="shrink-0 rounded-full bg-white/15 px-3 py-1 text-[11px]/[normal] font-semibold tracking-[1px] max-[479px]:hidden">
            CLIENT PORTAL
          </span>
        </Link>
        <Link
          href="/"
          className="shrink-0 rounded-lg text-sm/[normal] font-semibold text-white/80 underline-offset-4 hover:text-white hover:underline"
        >
          <span aria-hidden="true">← </span>Back to website
        </Link>
      </div>
    </header>
  );
}
