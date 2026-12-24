import { beforeEach, describe, expect, it, vi } from "vitest";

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

const row = {
  id: "client-1",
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

  mocks.requireAdmin.mockResolvedValue({ role: "admin" });
  mocks.createSupabaseServerClient.mockResolvedValue({ from });

  from.mockReturnValue(query);
  query.select.mockReturnValue(query);
  query.eq.mockReturnValue(query);
  query.order.mockReturnValue(query);
});

describe("Admin client listing", () => {
  it("returns mapped client profiles", async () => {
    query.range.mockResolvedValue({
      data: [row],
      error: null,
      count: 1,
    });

    expect(await listClients()).toEqual({
      status: "ok",
      data: [{
        id: row.id,
        firstName: row.first_name,
        lastName: row.last_name,
        email: row.email,
        organisation: null,
        createdAt: row.created_at,
      }],
    });

    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith("profiles");
    expect(query.eq).toHaveBeenCalledWith("role", "client");
    expect(query.select).toHaveBeenCalledWith(
      "id, first_name, last_name, email, organisation, created_at",
      { count: "exact" },
    );
  });

  it("returns an empty successful result", async () => {
    query.range.mockResolvedValue({
      data: [],
      error: null,
      count: 0,
    });

    expect(await listClients()).toEqual({
      status: "ok",
      data: [],
    });
  });

  it("blocks unauthorised access before creating a client", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("Access denied"));

    await expect(listClients()).rejects.toThrow("Access denied");
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("handles missing Supabase configuration", async () => {
    mocks.createSupabaseServerClient.mockResolvedValue(null);

    expect(await listClients()).toEqual({
      status: "unavailable",
    });
  });

  it("handles database errors", async () => {
    query.range.mockResolvedValue({
      data: null,
      error: { code: "42501" },
      count: null,
    });

    expect(await listClients()).toEqual({
      status: "unavailable",
    });
  });

  it("handles thrown database errors", async () => {
    query.range.mockRejectedValue(new Error("Connection failed"));

    expect(await listClients()).toEqual({
      status: "unavailable",
    });
  });

  it("retrieves more than one batch of clients", async () => {
    const firstBatch = Array.from({ length: 100 }, (_, index) => ({
      ...row,
      id: `client-${index}`,
    }));

    query.range
      .mockResolvedValueOnce({
        data: firstBatch,
        error: null,
        count: 101,
      })
      .mockResolvedValueOnce({
        data: [{ ...row, id: "client-100" }],
        error: null,
        count: 101,
      });

    const result = await listClients();

    expect(result.status).toBe("ok");

    if (result.status === "ok") {
      expect(result.data).toHaveLength(101);
    }

    expect(query.range).toHaveBeenNthCalledWith(1, 0, 99);
    expect(query.range).toHaveBeenNthCalledWith(2, 100, 199);
  });

  it("does not return incomplete results when a later batch fails", async () => {
    query.range
      .mockResolvedValueOnce({
        data: [row],
        error: null,
        count: 2,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: "42501" },
        count: null,
      });

    expect(await listClients()).toEqual({
      status: "unavailable",
    });
  });
});
