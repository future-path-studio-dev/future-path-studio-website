import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  client: null as unknown,
  configured: true,
}));

vi.mock('@/lib/supabase/config', () => ({
  getSupabaseConfig: () => state.configured
    ? { url: 'https://example.invalid', publishableKey: 'test-key' }
    : null,
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.client,
}));

const { getEnquiryStore } = await import('@/features/enquiries/store');
const { getConsultationStore } = await import('@/features/consultations/store');
const { getResourceEnquiryStore } = await import('@/features/resources/enquiryStore');

describe('submission stores', () => {
  let from: ReturnType<typeof vi.fn>;
  let insert: ReturnType<typeof vi.fn>;
  let select: ReturnType<typeof vi.fn>;
  let eq: ReturnType<typeof vi.fn>;
  let maybeSingle: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    state.configured = true;
    insert = vi.fn().mockResolvedValue({ error: null });
    maybeSingle = vi.fn().mockResolvedValue({
      data: { id: 'service-123' },
      error: null,
    });
    eq = vi.fn().mockReturnThis();
    select = vi.fn().mockReturnValue({ eq, maybeSingle });

    from = vi.fn((table: string) => ({
      insert,
      ...(table === 'services' ? { select } : {}),
    }));

    state.client = { from };
  });

  it('saves a contact enquiry', async () => {
    const store = getEnquiryStore();

    await store!.save({
      source: 'contact-page',
      firstName: 'Alex',
      lastName: 'Taylor',
      email: 'alex@example.com',
      subject: 'Website enquiry',
      message: 'I would like more information.',
    });

    expect(from).toHaveBeenCalledWith('enquiries');
    expect(insert).toHaveBeenCalledWith({
      source: 'contact_page',
      first_name: 'Alex',
      last_name: 'Taylor',
      email: 'alex@example.com',
      subject: 'Website enquiry',
      message: 'I would like more information.',
    });
  });

  it('saves a consultation after finding the published service', async () => {
    const store = getConsultationStore();

    await store!.save({
      serviceSlug: 'tas-development',
      firstName: 'Alex',
      lastName: 'Taylor',
      email: 'alex@example.com',
      phone: '',
      preferredDate: '2026-12-28',
      message: '',
    });

    expect(from).toHaveBeenNthCalledWith(1, 'services');
    expect(select).toHaveBeenCalledWith('id');
    expect(eq).toHaveBeenNthCalledWith(1, 'slug', 'tas-development');
    expect(eq).toHaveBeenNthCalledWith(2, 'is_published', true);
    expect(maybeSingle).toHaveBeenCalled();

    expect(from).toHaveBeenNthCalledWith(2, 'consultation_requests');
    expect(insert).toHaveBeenCalledWith({
      service_id: 'service-123',
      first_name: 'Alex',
      last_name: 'Taylor',
      email: 'alex@example.com',
      phone: null,
      preferred_date: '2026-12-28',
      message: null,
    });
  });

  it('rejects a consultation when the service is unavailable', async () => {
    maybeSingle.mockResolvedValueOnce({
      data: null,
      error: null,
    });

    const store = getConsultationStore();

    await expect(
      store!.save({
        serviceSlug: 'missing-service',
        firstName: 'Alex',
        lastName: 'Taylor',
        email: 'alex@example.com',
        phone: '',
        preferredDate: '2026-12-28',
        message: '',
      }),
    ).rejects.toThrow('The selected service is not available.');

    expect(from).toHaveBeenCalledTimes(1);
  });

  it('saves a resource enquiry using its resource slug', async () => {
    const store = getResourceEnquiryStore();

    await store!.save({
      resourceSlug: 'sample-resource',
      resourceTitle: 'Sample Resource',
      createdAt: '2026-12-23T00:00:00.000Z',
    });

    expect(from).toHaveBeenCalledWith('enquiries');
    expect(insert).toHaveBeenCalledWith({
      source: 'resource',
      resource_slug: 'sample-resource',
    });
  });

  it('propagates database errors', async () => {
    insert.mockResolvedValueOnce({
      error: new Error('Database insert failed'),
    });

    const store = getEnquiryStore();

    await expect(
      store!.save({
        source: 'contact-page',
        firstName: 'Alex',
        lastName: 'Taylor',
        email: 'alex@example.com',
        subject: 'Test',
        message: 'Test message',
      }),
    ).rejects.toThrow('Database insert failed');
  });

  it('returns no submission stores without Supabase configuration', () => {
    state.configured = false;

    expect(getEnquiryStore()).toBeNull();
    expect(getConsultationStore()).toBeNull();
    expect(getResourceEnquiryStore()).toBeNull();

    expect(from).not.toHaveBeenCalled();
  });

  it('fails safely when the configured client is unavailable', async () => {
    state.client = null;

    const store = getEnquiryStore();

    await expect(
      store!.save({
        source: 'contact-page',
        firstName: 'Alex',
        lastName: 'Taylor',
        email: 'alex@example.com',
        subject: 'Test',
        message: 'Test message',
      }),
    ).rejects.toThrow('Supabase is not configured.');
  });
});
