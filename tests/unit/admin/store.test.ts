import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type {
  EnquiryStatus,
  ConsultationStatus,
} from "@/features/admin/types";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createSupabaseServerClient: vi.fn(),
}));

vi.mock("@/features/auth/session", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

const {
  listEnquiries,
  listConsultations,
  setEnquiryStatus,
  setConsultationStatus,
} = await import("@/features/admin/store");

const id = "550e8400-e29b-41d4-a716-446655440000";
const page = { page: 1, pageSize: 50 };

const enquiry = {
  id,
  user_id: null,
  source: "contact_page",
  resource_slug: null,
  resource_title: null,
  first_name: "Test",
  last_name: "Client",
  email: "client@example.com",
  subject: "Service enquiry",
  message: "Test message",
  status: "new",
  created_at: "2026-12-23T00:00:00Z",
};

const consultation = {
  id,
  user_id: id,
  service_id: id,
  first_name: "Test",
  last_name: "Client",
  email: "client@example.com",
  phone: "0400000000",
  preferred_date: "2027-01-15",
  message: null,
  status: "pending",
  created_at: "2026-12-23T00:00:00Z",
  services: { title: "RTO Consulting" },
};

function createQuery() {
  return {
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn(),
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
  };
}

let query: ReturnType<typeof createQuery>;
let from: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();

  vi.spyOn(console, "error").mockImplementation(() => {});

  query = createQuery();
  from = vi.fn().mockReturnValue(query);

  mocks.requireAdmin.mockResolvedValue({
    id,
    email: "admin@example.com",
    role: "admin",
  });

  mocks.createSupabaseServerClient.mockResolvedValue({ from });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Admin shared data contract", () => {
  it("returns explicitly selected and mapped enquiry rows", async () => {
    query.range.mockResolvedValue({
      data: [{ ...enquiry, internal_note: "private" }],
      error: null,
      count: 1,
    });

    expect(await listEnquiries(page)).toEqual({
      status: "ok",
      data: {
        rows: [{
          id,
          userId: null,
          source: "contact_page",
          resourceSlug: null,
          resourceTitle: null,
          firstName: "Test",
          lastName: "Client",
          email: "client@example.com",
          subject: "Service enquiry",
          message: "Test message",
          status: "new",
          createdAt: "2026-12-23T00:00:00Z",
        }],
        total: 1,
      },
    });

    expect(from).toHaveBeenCalledWith("enquiries");

    expect(query.select).toHaveBeenCalledWith(
      "id, user_id, source, resource_slug, resource_title, first_name, last_name, email, subject, message, status, created_at",
      { count: "exact" }
    );

    expect(query.order).toHaveBeenNthCalledWith(
      1, "created_at", { ascending: false }
    );

    expect(query.order).toHaveBeenNthCalledWith(
      2, "id", { ascending: false }
    );

    expect(query.range).toHaveBeenCalledWith(0, 49);
  });

  it("maps consultation rows and the related service title", async () => {
    query.range.mockResolvedValue({
      data: [consultation],
      error: null,
      count: 25,
    });

    expect(
      await listConsultations({ page: 2, pageSize: 10 })
    ).toEqual({
      status: "ok",
      data: {
        rows: [{
          id,
          userId: id,
          firstName: "Test",
          lastName: "Client",
          email: "client@example.com",
          serviceName: "RTO Consulting",
          phone: "0400000000",
          preferredDate: "2027-01-15",
          message: null,
          status: "pending",
          createdAt: "2026-12-23T00:00:00Z",
        }],
        total: 25,
      },
    });

    expect(from).toHaveBeenCalledWith("consultation_requests");

    expect(query.select).toHaveBeenCalledWith(
      "id, user_id, service_id, first_name, last_name, email, phone, preferred_date, message, status, created_at, services(title)",
      { count: "exact" }
    );

    expect(query.range).toHaveBeenCalledWith(10, 19);
  });

  it("supports a missing related service", async () => {
    query.range.mockResolvedValue({
      data: [{
        ...consultation,
        service_id: null,
        services: null,
      }],
      error: null,
      count: 1,
    });

    expect(await listConsultations(page)).toMatchObject({
      status: "ok",
      data: {
        rows: [{ serviceName: null }],
        total: 1,
      },
    });
  });

  it.each([
    { name: "enquiries", run: () => listEnquiries(page) },
    { name: "consultations", run: () => listConsultations(page) },
  ])("returns an honest empty state for $name", async ({ run }) => {
    query.range.mockResolvedValue({
      data: [],
      error: null,
      count: 0,
    });

    expect(await run()).toEqual({
      status: "ok",
      data: { rows: [], total: 0 },
    });
  });

  it("rejects malformed enquiry rows without dropping them", async () => {
    query.range.mockResolvedValue({
      data: [enquiry, { ...enquiry, status: "archived" }],
      error: null,
      count: 2,
    });

    expect(await listEnquiries(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin enquiries failed", "invalid_data"
    );
  });

  it("rejects a malformed consultation service relation", async () => {
    query.range.mockResolvedValue({
      data: [{ ...consultation, services: { title: 123 } }],
      error: null,
      count: 1,
    });

    expect(await listConsultations(page)).toEqual({
      status: "unavailable",
    });
  });

  it("rejects a missing exact count", async () => {
    query.range.mockResolvedValue({
      data: [enquiry],
      error: null,
      count: null,
    });

    expect(await listEnquiries(page)).toEqual({
      status: "unavailable",
    });
  });

  it.each([
    { page: 0, pageSize: 50 },
    { page: 1, pageSize: 101 },
    { page: 1, pageSize: 0 },
    { page: 1.5, pageSize: 50 },
  ])("rejects invalid pagination %j", async (input) => {
    expect(await listEnquiries(input)).toEqual({
      status: "unavailable",
    });

    expect(from).not.toHaveBeenCalled();
  });

  it("updates only the enquiry status", async () => {
    query.maybeSingle.mockResolvedValue({
      data: { id },
      error: null,
    });

    expect(await setEnquiryStatus(id, "resolved")).toBe("ok");

    expect(from).toHaveBeenCalledWith("enquiries");
    expect(query.update).toHaveBeenCalledWith({
      status: "resolved",
    });
    expect(query.eq).toHaveBeenCalledWith("id", id);
    expect(query.select).toHaveBeenCalledWith("id");
  });

  it("updates only the consultation status", async () => {
    query.maybeSingle.mockResolvedValue({
      data: { id },
      error: null,
    });

    expect(
      await setConsultationStatus(id, "confirmed")
    ).toBe("ok");

    expect(from).toHaveBeenCalledWith("consultation_requests");
    expect(query.update).toHaveBeenCalledWith({
      status: "confirmed",
    });
    expect(query.eq).toHaveBeenCalledWith("id", id);
    expect(query.select).toHaveBeenCalledWith("id");
  });

  it("returns invalid for an unsupported enquiry status", async () => {
    expect(
      await setEnquiryStatus(id, "deleted" as EnquiryStatus)
    ).toBe("invalid");

    expect(from).not.toHaveBeenCalled();
  });

  it("returns invalid for an unsupported consultation status", async () => {
    expect(
      await setConsultationStatus(id, "resolved" as ConsultationStatus)
    ).toBe("invalid");

    expect(from).not.toHaveBeenCalled();
  });

  it("returns invalid for an invalid UUID", async () => {
    expect(
      await setEnquiryStatus("invalid-id", "resolved")
    ).toBe("invalid");

    expect(from).not.toHaveBeenCalled();
  });

  it("returns not_found when no database row is updated", async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    expect(
      await setEnquiryStatus(id, "resolved")
    ).toBe("not_found");
  });

  it("returns unavailable for a database update error", async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: "42501", message: "Permission denied" },
    });

    expect(
      await setConsultationStatus(id, "confirmed")
    ).toBe("unavailable");
  });

  it("returns invalid for a database constraint violation", async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: "23514" },
    });

    expect(
      await setEnquiryStatus(id, "resolved")
    ).toBe("invalid");
  });

  it.each([
    { name: "list enquiries", run: () => listEnquiries(page) },
    { name: "list consultations", run: () => listConsultations(page) },
    { name: "update enquiry", run: () => setEnquiryStatus(id, "resolved") },
    { name: "update consultation", run: () => setConsultationStatus(id, "confirmed") },
  ])("preserves authentication redirects: $name", async ({ run }) => {
    mocks.requireAdmin.mockRejectedValueOnce(
      new Error("Access denied")
    );

    await expect(run()).rejects.toThrow("Access denied");

    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("returns unavailable when Supabase is not configured", async () => {
    mocks.createSupabaseServerClient.mockResolvedValueOnce(null);

    expect(await listEnquiries(page)).toEqual({
      status: "unavailable",
    });
  });

  it("logs only the error code, never sensitive details", async () => {
    query.range.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "private email and token",
      },
      count: null,
    });

    expect(await listEnquiries(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin enquiries failed",
      "42501"
    );
  });

  it("handles network exceptions without exposing error messages", async () => {
    query.range.mockRejectedValueOnce(
      new Error("private network details")
    );

    expect(await listEnquiries(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin enquiries failed",
      "unknown"
    );
  });
});
