import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createSupabaseServerClient: vi.fn(),
}));

vi.mock('@/features/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

const {
  listAdminEnquiries,
  listAdminConsultations,
  updateEnquiryStatus,
  updateConsultationStatus,
} = await import('@/features/admin/store');

const id = '550e8400-e29b-41d4-a716-446655440000';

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

  query = createQuery();
  from = vi.fn().mockReturnValue(query);

  mocks.requireAdmin.mockResolvedValue({
    id,
    email: 'admin@example.com',
    role: 'admin',
  });

  mocks.createSupabaseServerClient.mockResolvedValue({ from });
});

describe('Admin database store', () => {
  it('lists enquiries with default pagination', async () => {
    const data = [{ id, status: 'new' }];
    query.range.mockResolvedValue({ data, error: null, count: 1 });

    expect(await listAdminEnquiries()).toEqual({
      items: data,
      total: 1,
    });

    expect(mocks.requireAdmin).toHaveBeenCalledTimes(1);
    expect(from).toHaveBeenCalledWith('enquiries');
    expect(query.select).toHaveBeenCalledWith('*', { count: 'exact' });
    expect(query.order).toHaveBeenCalledWith(
      'created_at',
      { ascending: false }
    );
    expect(query.range).toHaveBeenCalledWith(0, 49);
  });

  it('lists consultations with custom pagination', async () => {
    const data = [{ id, status: 'pending' }];
    query.range.mockResolvedValue({ data, error: null, count: 25 });

    expect(await listAdminConsultations(2, 10)).toEqual({
      items: data,
      total: 25,
    });

    expect(from).toHaveBeenCalledWith('consultation_requests');
    expect(query.range).toHaveBeenCalledWith(10, 19);
  });

  it('returns an empty list when no records exist', async () => {
    query.range.mockResolvedValue({
      data: [],
      error: null,
      count: 0,
    });

    expect(await listAdminEnquiries()).toEqual({
      items: [],
      total: 0,
    });
  });

  it('updates only the enquiry status', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { id },
      error: null,
    });

    await updateEnquiryStatus(id, 'resolved');

    expect(from).toHaveBeenCalledWith('enquiries');
    expect(query.update).toHaveBeenCalledWith({ status: 'resolved' });
    expect(query.eq).toHaveBeenCalledWith('id', id);
    expect(query.select).toHaveBeenCalledWith('id');
  });

  it('updates only the consultation status', async () => {
    query.maybeSingle.mockResolvedValue({
      data: { id },
      error: null,
    });

    await updateConsultationStatus(id, 'confirmed');

    expect(from).toHaveBeenCalledWith('consultation_requests');
    expect(query.update).toHaveBeenCalledWith({ status: 'confirmed' });
    expect(query.eq).toHaveBeenCalledWith('id', id);
  });

  it.each([
    { name: 'list enquiries', run: () => listAdminEnquiries() },
    { name: 'list consultations', run: () => listAdminConsultations() },
    { name: 'update enquiry', run: () => updateEnquiryStatus(id, 'resolved') },
    { name: 'update consultation', run: () => updateConsultationStatus(id, 'confirmed') },
  ])('blocks unauthorised access: $name', async ({ run }) => {
    mocks.requireAdmin.mockRejectedValueOnce(
      new Error('Access denied')
    );

    await expect(run()).rejects.toThrow('Access denied');

    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it('rejects an invalid enquiry status', async () => {
    await expect(
      updateEnquiryStatus(id, 'deleted')
    ).rejects.toThrow('Invalid enquiry ID or status.');

    expect(from).not.toHaveBeenCalled();
  });

  it('rejects an invalid consultation status', async () => {
    await expect(
      updateConsultationStatus(id, 'resolved')
    ).rejects.toThrow('Invalid consultation ID or status.');

    expect(from).not.toHaveBeenCalled();
  });

  it('rejects an invalid record ID', async () => {
    await expect(
      updateEnquiryStatus('invalid-id', 'resolved')
    ).rejects.toThrow('Invalid enquiry ID or status.');

    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    [0, 50],
    [1, 101],
    [1, 0],
    [1.5, 50],
  ])('rejects invalid pagination: %s, %s', async (page, size) => {
    await expect(
      listAdminEnquiries(page, size)
    ).rejects.toThrow('Invalid pagination.');

    expect(from).not.toHaveBeenCalled();
  });

  it('fails when the database connection is unavailable', async () => {
    mocks.createSupabaseServerClient.mockResolvedValueOnce(null);

    await expect(
      listAdminEnquiries()
    ).rejects.toThrow('Database is unavailable.');
  });

  it('handles database read errors', async () => {
    query.range.mockResolvedValue({
      data: null,
      error: { code: '42501' },
      count: null,
    });

    await expect(
      listAdminEnquiries()
    ).rejects.toThrow('Could not load enquiries.');
  });

  it('fails when an update matches no record', async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: null,
    });

    await expect(
      updateEnquiryStatus(id, 'resolved')
    ).rejects.toThrow('Could not update enquiry status.');
  });

  it('handles database update errors', async () => {
    query.maybeSingle.mockResolvedValue({
      data: null,
      error: { code: '42501' },
    });

    await expect(
      updateConsultationStatus(id, 'confirmed')
    ).rejects.toThrow('Could not update consultation status.');
  });
});
