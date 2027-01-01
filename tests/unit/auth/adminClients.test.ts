import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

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

const { listClients } = await import("@/features/auth/adminClients");

const page = { page: 1, pageSize: 50 };

const row = {
  id: "550e8400-e29b-41d4-a716-446655440000",
  first_name: "Alex",
  last_name: "Taylor",
  email: "alex@example.com",
  organisation: null,
  created_at: "2026-12-25T00:00:00Z",
};

const query = {
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  range: vi.fn(),
};

const from = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();

  vi.spyOn(console, "error").mockImplementation(() => {});

  mocks.requireAdmin.mockResolvedValue({ role: "admin" });
  mocks.createSupabaseServerClient.mockResolvedValue({ from });

  from.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.order.mockReturnValue(query);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Admin client listing", () => {
  it("returns validated and mapped client profiles", async () => {
    query.range.mockResolvedValue({
      data: [{ ...row, private_field: "not exposed" }],
      error: null,
      count: 1,
    });

    expect(await listClients(page)).toEqual({
      status: "ok",
      data: {
        rows: [{
          id: row.id,
          firstName: row.first_name,
          lastName: row.last_name,
          email: row.email,
          organisation: null,
          createdAt: row.created_at,
        }],
        total: 1,
      },
    });

    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith("profiles");
    expect(query.eq).toHaveBeenCalledWith("role", "client");

    expect(query.select).toHaveBeenCalledWith(
      "id, first_name, last_name, email, organisation, created_at",
      { count: "exact" }
    );

    expect(query.order).toHaveBeenNthCalledWith(
      1, "created_at", { ascending: false }
    );

    expect(query.order).toHaveBeenNthCalledWith(
      2, "id", { ascending: false }
    );

    expect(query.range).toHaveBeenCalledTimes(1);
    expect(query.range).toHaveBeenCalledWith(0, 49);
  });

  it("retrieves only one requested page", async () => {
    query.range.mockResolvedValue({
      data: [row],
      error: null,
      count: 101,
    });

    expect(
      await listClients({ page: 2, pageSize: 100 })
    ).toMatchObject({
      status: "ok",
      data: {
        rows: [{ id: row.id }],
        total: 101,
      },
    });

    expect(from).toHaveBeenCalledTimes(1);
    expect(query.range).toHaveBeenCalledTimes(1);
    expect(query.range).toHaveBeenCalledWith(100, 199);
  });

  it("preserves nullable profile fields", async () => {
    query.range.mockResolvedValue({
      data: [{
        ...row,
        first_name: null,
        last_name: null,
        email: null,
        organisation: null,
      }],
      error: null,
      count: 1,
    });

    expect(await listClients(page)).toMatchObject({
      status: "ok",
      data: {
        rows: [{
          firstName: null,
          lastName: null,
          email: null,
          organisation: null,
        }],
        total: 1,
      },
    });
  });

  it("returns an empty successful result", async () => {
    query.range.mockResolvedValue({
      data: [],
      error: null,
      count: 0,
    });

    expect(await listClients(page)).toEqual({
      status: "ok",
      data: { rows: [], total: 0 },
    });
  });

  it("blocks unauthorised access before creating a client", async () => {
    mocks.requireAdmin.mockRejectedValue(
      new Error("Access denied")
    );

    await expect(
      listClients(page)
    ).rejects.toThrow("Access denied");

    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("handles missing Supabase configuration", async () => {
    mocks.createSupabaseServerClient.mockResolvedValue(null);

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });
  });

  it.each([
    { page: 0, pageSize: 50 },
    { page: 1, pageSize: 101 },
    { page: 1, pageSize: 0 },
    { page: 1.5, pageSize: 50 },
    { page: Number.MAX_SAFE_INTEGER, pageSize: 100 },
  ])("rejects invalid pagination %j", async (input) => {
    expect(await listClients(input)).toEqual({
      status: "unavailable",
    });

    expect(from).not.toHaveBeenCalled();
  });

  it("rejects malformed database IDs", async () => {
    query.range.mockResolvedValue({
      data: [{ ...row, id: "invalid-id" }],
      error: null,
      count: 1,
    });

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });
  });

  it("rejects malformed rows instead of returning incomplete data", async () => {
    query.range.mockResolvedValue({
      data: [row, { ...row, email: 123 }],
      error: null,
      count: 2,
    });

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin clients failed",
      "invalid_data"
    );
  });

  it("rejects a missing exact count", async () => {
    query.range.mockResolvedValue({
      data: [row],
      error: null,
      count: null,
    });

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });
  });

  it("rejects responses larger than the requested page", async () => {
    query.range.mockResolvedValue({
      data: [row, row],
      error: null,
      count: 2,
    });

    expect(
      await listClients({ page: 1, pageSize: 1 })
    ).toEqual({
      status: "unavailable",
    });
  });

  it("handles database permission errors safely", async () => {
    query.range.mockResolvedValue({
      data: null,
      error: {
        code: "42501",
        message: "private account details",
      },
      count: null,
    });

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin clients failed",
      "42501"
    );
  });

  it("handles thrown database errors safely", async () => {
    query.range.mockRejectedValue(
      new Error("private connection details")
    );

    expect(await listClients(page)).toEqual({
      status: "unavailable",
    });

    expect(console.error).toHaveBeenCalledWith(
      "admin clients failed",
      "unknown"
    );
  });
});
