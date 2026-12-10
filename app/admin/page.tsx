import type { Metadata } from "next";
import { Suspense } from "react";
import { revalidatePath } from "next/cache";
import SignOutButton from "@/components/auth/SignOutButton";
import { PortalLoading, PortalShell } from "@/components/portal/PortalShell";
import { requireAdmin } from "@/features/auth/session";
import {
  getAdminEnquiries,
  updateEnquiryStatus,
  type EnquiryStatus,
} from "@/features/enquiries/admin";

export const metadata: Metadata = {
  title: "Admin | The Future Path Studio",
  robots: { index: false },
};

async function changeEnquiryStatus(formData: FormData) {
  "use server";

  const enquiryId = formData.get("enquiryId");
  const status = formData.get("status");

  if (
    typeof enquiryId !== "string" ||
    typeof status !== "string" ||
    !["new", "in_progress", "resolved"].includes(status)
  ) {
    throw new Error("Invalid enquiry update.");
  }

  await updateEnquiryStatus(enquiryId, status as EnquiryStatus);
  revalidatePath("/admin");
}

export default function AdminPage() {
  return (
    <PortalShell>
      <Suspense fallback={<PortalLoading label="Loading enquiries…" />}>
        <AdminHome />
      </Suspense>
    </PortalShell>
  );
}

async function AdminHome() {
  const user = await requireAdmin();
  const enquiries = await getAdminEnquiries();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[13px]/[18px] font-semibold text-brand-secondary">
            ADMIN
          </p>
          <h1 className="text-[32px]/[40px] font-bold text-foreground">
            Enquiry Management
          </h1>
          <p className="text-base/[26px] text-muted">
            Signed in as {user.email}
          </p>
        </div>
        <SignOutButton />
      </div>

      <div className="rounded-xl border border-border bg-white p-5">
        <p className="text-sm text-muted">Total enquiries</p>
        <p className="text-3xl font-bold text-foreground">
          {enquiries.length}
        </p>
      </div>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-foreground">
          Customer enquiries
        </h2>

        {enquiries.length === 0 ? (
          <p className="rounded-xl border border-border p-6 text-muted">
            No enquiries have been received yet.
          </p>
        ) : (
          enquiries.map((enquiry) => (
            <article
              key={enquiry.id}
              className="space-y-4 rounded-xl border border-border bg-white p-5"
            >
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h3 className="font-bold text-foreground">
                    {enquiry.first_name} {enquiry.last_name}
                  </h3>
                  <p className="text-sm text-muted">{enquiry.email}</p>
                </div>
                <span className="text-sm font-semibold text-brand-secondary">
                  {enquiry.status.replace("_", " ")}
                </span>
              </div>

              <div>
                <p className="font-semibold text-foreground">
                  {enquiry.subject}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-sm text-muted">
                  {enquiry.message}
                </p>
              </div>

              <p className="text-xs text-muted">
                Received: {new Date(enquiry.created_at).toLocaleString()}
              </p>

              <form action={changeEnquiryStatus} className="flex flex-wrap gap-3">
                <input
                  type="hidden"
                  name="enquiryId"
                  value={enquiry.id}
                />
                <select
                  name="status"
                  defaultValue={enquiry.status}
                  className="rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <option value="new">New</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                </select>
                <button
                  type="submit"
                  className="rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white"
                >
                  Update Status
                </button>
              </form>
            </article>
          ))
        )}
      </section>
    </div>
  );
}