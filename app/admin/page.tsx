
import type { Metadata } from "next";
import { Suspense } from "react";
import { revalidatePath } from "next/cache";
import SignOutButton from "@/components/auth/SignOutButton";
import { PortalLoading, PortalShell } from "@/components/portal/PortalShell";
import { requireAdmin } from "@/features/auth/session";
import { getAdminClients } from "@/features/auth/adminClients";
import {
  getAdminEnquiries,
  updateEnquiryStatus,
  type EnquiryStatus,
} from "@/features/enquiries/admin";
import {
  getAdminResources,
  createAdminResource,
  updateAdminResource,
  type ResourceInput,
} from "@/features/resources/admin";

export const metadata: Metadata = {
  title: "Admin | The Future Path Studio",
  robots: { index: false },
};

function readResource(formData: FormData): ResourceInput {
  const sectionsText = String(formData.get("sections") || "").trim();

  let sections: unknown = null;
  if (sectionsText) {
    sections = JSON.parse(sectionsText);
    if (!Array.isArray(sections)) {
      throw new Error("Resource sections must be a JSON array.");
    }
  }

  return {
    title: String(formData.get("title") || "").trim(),
    slug: String(formData.get("slug") || "").trim().toLowerCase(),
    description: String(formData.get("description") || "").trim(),
    category: String(formData.get("category") || ""),
    resource_type: String(formData.get("resource_type") || ""),
    meta: String(formData.get("meta") || "").trim(),
    is_published: formData.get("is_published") === "on",
    featured: formData.get("featured") === "on",
    sections,
    preview_slot: formData.get("preview_slot") === "on",
  };
}

async function saveResource(formData: FormData) {
  "use server";

  await requireAdmin();

  const id = String(formData.get("id") || "");
  const resource = readResource(formData);

  if (!resource.title || !resource.slug || !resource.category || !resource.resource_type) {
    throw new Error("Title, slug, category and resource type are required.");
  }

  if (resource.title.length > 200 || resource.slug.length > 200) {
    throw new Error("Title and slug must be 200 characters or fewer.");
  }

  if (resource.featured && !resource.is_published) {
    throw new Error("A featured resource must be published.");
  }

  if (id) {
    await updateAdminResource(id, resource);
  } else {
    await createAdminResource(resource);
  }

  revalidatePath("/admin");
  revalidatePath("/resources");
}

async function changeEnquiryStatus(formData: FormData) {
  "use server";

  await requireAdmin();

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
      <Suspense fallback={<PortalLoading label="Loading admin dashboard…" />}>
        <AdminHome />
      </Suspense>
    </PortalShell>
  );
}

async function AdminHome() {
  const user = await requireAdmin();
  const enquiries = await getAdminEnquiries();
  const clients = await getAdminClients();
  const resources = await getAdminResources();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-[13px] font-semibold text-brand-secondary">ADMIN</p>
          <h1 className="text-[32px] font-bold text-foreground">Admin Dashboard</h1>
          <p className="text-base text-muted">Signed in as {user.email}</p>
        </div>
        <SignOutButton />
      </div>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-foreground">Resource Management</h2>
        <p className="text-sm text-muted">
          {resources.length} resources · {resources.filter((r) => r.is_published).length} published
        </p>

        <details className="rounded-xl border border-border bg-white p-5">
          <summary className="cursor-pointer font-semibold text-brand-primary">
            + Create new resource
          </summary>
          <ResourceForm action={saveResource} />
        </details>

        {resources.map((resource) => (
          <details key={resource.id} className="rounded-xl border border-border bg-white p-5">
            <summary className="cursor-pointer">
              <span className="font-semibold">{resource.title}</span>
              <span className="ml-2 text-xs text-muted">
                {resource.is_published ? "Published" : "Draft"}
                {resource.featured ? " · Featured" : ""}
              </span>
            </summary>
            <ResourceForm resource={resource} action={saveResource} />
          </details>
        ))}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-foreground">Registered clients</h2>
        <p className="text-sm text-muted">Total clients: {clients.length}</p>

        {clients.length === 0 ? (
          <p className="rounded-xl border border-border p-6 text-muted">
            No clients have registered yet.
          </p>
        ) : (
          clients.map((client) => (
            <article key={client.id} className="rounded-xl border border-border bg-white p-5">
              <h3 className="font-bold text-foreground">
                {client.first_name || ""} {client.last_name || ""}
              </h3>
              <p className="text-sm text-muted">{client.email || "No email"}</p>
              <p className="text-sm text-muted">
                Organisation: {client.organisation || "Not provided"}
              </p>
              <p className="text-xs text-muted">
                Registered: {new Date(client.created_at).toLocaleString()}
              </p>
            </article>
          ))
        )}
      </section>

      <section className="space-y-4">
        <h2 className="text-xl font-bold text-foreground">Customer enquiries</h2>
        <p className="text-sm text-muted">Total enquiries: {enquiries.length}</p>

        {enquiries.length === 0 ? (
          <p className="rounded-xl border border-border p-6 text-muted">
            No enquiries have been received yet.
          </p>
        ) : (
          enquiries.map((enquiry) => (
            <article key={enquiry.id} className="space-y-4 rounded-xl border border-border bg-white p-5">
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
                <p className="font-semibold text-foreground">{enquiry.subject}</p>
                <p className="mt-2 whitespace-pre-wrap text-sm text-muted">
                  {enquiry.message}
                </p>
              </div>
              <p className="text-xs text-muted">
                Received: {new Date(enquiry.created_at).toLocaleString()}
              </p>
              <form action={changeEnquiryStatus} className="flex flex-wrap gap-3">
                <input type="hidden" name="enquiryId" value={enquiry.id} />
                <select name="status" defaultValue={enquiry.status} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <option value="new">New</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                </select>
                <button type="submit" className="rounded-lg bg-brand-primary px-4 py-2 text-sm font-semibold text-white">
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

function ResourceForm({
  resource,
  action,
}: {
  resource?: Awaited<ReturnType<typeof getAdminResources>>[number];
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <form action={action} className="mt-5 grid gap-4">
      <input type="hidden" name="id" value={resource?.id || ""} />

      <label className="grid gap-1 text-sm">
        Title
        <input required name="title" defaultValue={resource?.title || ""} className="rounded-lg border p-2" />
      </label>

      <label className="grid gap-1 text-sm">
        URL slug
        <input required name="slug" defaultValue={resource?.slug || ""} className="rounded-lg border p-2" />
      </label>

      <label className="grid gap-1 text-sm">
        Description
        <textarea required name="description" defaultValue={resource?.description || ""} rows={3} className="rounded-lg border p-2" />
      </label>

      <label className="grid gap-1 text-sm">
        Category
        <select name="category" defaultValue={resource?.category || "compliance"} className="rounded-lg border p-2">
          <option value="compliance">Compliance</option>
          <option value="llnd">LLND</option>
          <option value="tas-assessment">TAS & Assessment</option>
          <option value="validation-moderation">Validation & Moderation</option>
          <option value="staff-capability">Staff Capability</option>
        </select>
      </label>

      <label className="grid gap-1 text-sm">
        Resource type
        <select name="resource_type" defaultValue={resource?.resource_type || "toolkit"} className="rounded-lg border p-2">
          <option value="toolkit">Toolkit</option>
          <option value="template">Template</option>
          <option value="pack">Pack</option>
          <option value="program">Program</option>
          <option value="resources">Resources</option>
        </select>
      </label>

      <label className="grid gap-1 text-sm">
        Card meta
        <input name="meta" defaultValue={resource?.meta || ""} className="rounded-lg border p-2" />
      </label>

      <label className="grid gap-1 text-sm">
        Detail sections (JSON array; leave blank for shared default)
        <textarea
          name="sections"
          rows={8}
          defaultValue={resource?.sections ? JSON.stringify(resource.sections, null, 2) : ""}
          placeholder='[{"heading":"Who it is for","body":"Description here"}]'
          className="rounded-lg border p-2 font-mono text-xs"
        />
      </label>

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="is_published" defaultChecked={resource?.is_published ?? true} />
        Published
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="featured" defaultChecked={resource?.featured ?? false} />
        Featured resource
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="preview_slot" defaultChecked={resource?.preview_slot ?? false} />
        Show preview image slot
      </label>

      <button type="submit" className="rounded-lg bg-brand-primary px-5 py-3 text-sm font-semibold text-white">
        {resource ? "Save resource changes" : "Create resource"}
      </button>
    </form>
  );
}
