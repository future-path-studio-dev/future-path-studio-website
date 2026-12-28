import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase } from '../support/fakeSupabase';

type Calls = [string, string, ...unknown[]][];
type TableResults = Record<string, { data?: unknown; error?: unknown }>;

const state = vi.hoisted(() => ({
  client: null as unknown,
  results: {} as TableResults,
  calls: [] as Calls,
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.client,
}));

vi.mock('next/server', () => ({ connection: async () => {} }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

const { getClientPortalData, unavailablePortalData } = await import('@/features/client/portalData');

function builder(table: string, result: { data?: unknown; error?: unknown }) {
  const record = (method: string, args: unknown[]) => state.calls.push([table, method, ...args]);
  const b = {
    select: (...args: unknown[]) => {
      record('select', args);
      return b;
    },
    eq: (...args: unknown[]) => {
      record('eq', args);
      return b;
    },
    order: (...args: unknown[]) => {
      record('order', args);
      return b;
    },
    maybeSingle: () => {
      record('maybeSingle', []);
      return Promise.resolve(result);
    },
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return b;
}

function makeClient() {
  const authClient = fakeSupabase();
  return {
    ...authClient,
    from: (table: string) => {
      state.calls.push([table, 'from']);
      return builder(table, state.results[table] ?? { data: [], error: null });
    },
  };
}

const profileRow = {
  first_name: 'Utsab',
  last_name: 'Ghimire',
  email: 'utsab@example.com',
  organisation: 'Example Institute',
};

const enquiryRows = [
  {
    id: 'enq-1',
    source: 'contact_page',
    subject: 'TAS enquiry',
    message: 'Please contact me.',
    resource_slug: null,
    resource_title: null,
    status: 'new',
    created_at: '2026-12-03T00:00:00Z',
  },
  {
    id: 'enq-2',
    source: 'resource',
    subject: 'Resource enquiry',
    message: 'About the starter kit.',
    resource_slug: 'compliance-starter-kits-for-new-rtos',
    resource_title: 'Compliance Starter Kits for New RTOs',
    status: 'resolved',
    created_at: '2026-12-01T00:00:00Z',
  },
];

const consultationRows = [
  {
    id: 'con-1',
    phone: null,
    preferred_date: '2026-12-16',
    message: null,
    status: 'confirmed',
    created_at: '2026-12-02T00:00:00Z',
    services: { title: 'RTO Compliance Consulting' },
  },
  {
    id: 'con-2',
    phone: '0400 000 000',
    preferred_date: null,
    message: 'General question',
    status: 'pending',
    created_at: '2026-12-04T00:00:00Z',
    services: null,
  },
];

const savedRows = [
  {
    id: 'saved-1',
    created_at: '2026-12-05T00:00:00Z',
    resources: { slug: 'tas-templates', title: 'TAS Templates', category: 'tas-assessment' },
  },
  {
    id: 'saved-2',
    created_at: '2026-12-04T00:00:00Z',
    resources: null,
  },
];

beforeEach(() => {
  state.calls = [];
  state.results = {
    profiles: { data: profileRow, error: null },
    enquiries: { data: enquiryRows, error: null },
    consultation_requests: { data: consultationRows, error: null },
    saved_resources: { data: savedRows, error: null },
  };
  state.client = makeClient();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('live client portal data (W5-U2)', () => {
  it('loads and maps only the signed-in user’s records', async () => {
    const data = await getClientPortalData();

    expect(data.source).toBe('live');
    expect(data.profile).toEqual({
      status: 'ok',
      data: {
        firstName: 'Utsab',
        lastName: 'Ghimire',
        email: 'utsab@example.com',
        organisation: 'Example Institute',
      },
    });
    expect(data.enquiries).toEqual({
      status: 'ok',
      data: [
        {
          id: 'enq-1',
          source: 'contact_page',
          subject: 'TAS enquiry',
          message: 'Please contact me.',
          resourceSlug: null,
          resourceTitle: null,
          status: 'new',
          createdAt: '2026-12-03T00:00:00Z',
        },
        {
          id: 'enq-2',
          source: 'resource',
          subject: 'Resource enquiry',
          message: 'About the starter kit.',
          resourceSlug: 'compliance-starter-kits-for-new-rtos',
          resourceTitle: 'Compliance Starter Kits for New RTOs',
          status: 'resolved',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
    });
    expect(data.consultations).toEqual({
      status: 'ok',
      data: [
        {
          id: 'con-1',
          serviceName: 'RTO Compliance Consulting',
          preferredDate: '2026-12-16',
          phone: null,
          message: null,
          status: 'confirmed',
          createdAt: '2026-12-02T00:00:00Z',
        },
        {
          id: 'con-2',
          serviceName: null,
          preferredDate: null,
          phone: '0400 000 000',
          message: 'General question',
          status: 'pending',
          createdAt: '2026-12-04T00:00:00Z',
        },
      ],
    });
    // The unpublished saved resource keeps its row id but exposes no title,
    // slug or category.
    expect(data.savedResources).toEqual({
      status: 'ok',
      data: [
        {
          id: 'saved-1',
          resourceSlug: 'tas-templates',
          title: 'TAS Templates',
          category: 'tas-assessment',
          savedAt: '2026-12-05T00:00:00Z',
        },
        {
          id: 'saved-2',
          resourceSlug: null,
          title: null,
          category: null,
          savedAt: '2026-12-04T00:00:00Z',
        },
      ],
    });
  });

  it('queries with explicit ownership filters and minimal columns', async () => {
    await getClientPortalData();

    expect(state.calls).toContainEqual(['profiles', 'eq', 'id', confirmedUser.id]);
    expect(state.calls).toContainEqual(['enquiries', 'eq', 'user_id', confirmedUser.id]);
    expect(state.calls).toContainEqual(['consultation_requests', 'eq', 'user_id', confirmedUser.id]);
    expect(state.calls).toContainEqual(['saved_resources', 'eq', 'user_id', confirmedUser.id]);
    expect(state.calls).toContainEqual(['enquiries', 'order', 'created_at', { ascending: false }]);
    expect(state.calls).toContainEqual(['consultation_requests', 'order', 'created_at', { ascending: false }]);
    expect(state.calls).toContainEqual(['saved_resources', 'order', 'created_at', { ascending: false }]);

    for (const [table, method, ...args] of state.calls) {
      if (method === 'select') {
        const columns = String(args[0]);
        expect(columns).not.toContain('*');
        if (table === 'profiles') expect(columns).toBe('first_name, last_name, email, organisation');
        if (table === 'enquiries') expect(columns).not.toContain('email');
        expect(columns).not.toContain('role');
      }
    }
  });

  it('returns ok empty lists for a client with no records and ok null for a missing profile', async () => {
    state.results = {
      profiles: { data: null, error: null },
      enquiries: { data: [], error: null },
      consultation_requests: { data: [], error: null },
      saved_resources: { data: [], error: null },
    };

    const data = await getClientPortalData();
    expect(data.profile).toEqual({ status: 'ok', data: null });
    expect(data.enquiries).toEqual({ status: 'ok', data: [] });
    expect(data.consultations).toEqual({ status: 'ok', data: [] });
    expect(data.savedResources).toEqual({ status: 'ok', data: [] });
  });

  it('marks only the failing section unavailable and logs a code only', async () => {
    state.results.enquiries = {
      error: { code: '42501', message: 'permission denied for table enquiries (secret@example.com)' },
    };

    const data = await getClientPortalData();

    expect(data.enquiries).toEqual({ status: 'unavailable' });
    expect(data.profile.status).toBe('ok');
    expect(data.consultations.status).toBe('ok');
    expect(data.savedResources.status).toBe('ok');
    expect(console.error).toHaveBeenCalledWith('client portal enquiries failed', '42501');
    const logged = JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls);
    expect(logged).not.toContain('secret@example.com');
    expect(logged).not.toContain('permission denied');
  });

  it('treats unknown enum values as unavailable data, not a shorter list', async () => {
    state.results.consultation_requests = {
      data: [{ ...consultationRows[0], status: 'archived' }],
      error: null,
    };

    const data = await getClientPortalData();

    expect(data.consultations).toEqual({ status: 'unavailable' });
    expect(console.error).toHaveBeenCalledWith('client portal consultations failed', 'invalid_data');
  });

  it('denies unauthenticated requests before querying any table', async () => {
    const client = makeClient();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    state.client = client;

    await expect(getClientPortalData()).rejects.toThrow('NEXT_REDIRECT:/login');
    expect(state.calls.some(([table]) => table === 'profiles')).toBe(false);
  });

  it('has an explicit unavailable shape for unconfigured Supabase', () => {
    expect(unavailablePortalData()).toEqual({
      source: 'live',
      profile: { status: 'unavailable' },
      enquiries: { status: 'unavailable' },
      consultations: { status: 'unavailable' },
      savedResources: { status: 'unavailable' },
    });
  });
});
