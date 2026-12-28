import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

const client: { current: FakeSupabase | null } = { current: null };
const calls: string[] = [];

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    calls.push('createSupabaseServerClient');
    return client.current;
  },
}));

vi.mock('next/server', () => ({
  connection: async () => {
    calls.push('connection');
  },
}));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  usePathname: () => '/client',
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

const { getClientPortalData } = await import('@/features/client/portalData');
const { updateProfile } = await import('@/features/client/updateProfile');
const { sampleClientPortalData } = await import('@/features/client/sampleData');
const { default: ClientPortalPage } = await import('@/app/client/page');
const { default: ClientEnquiriesPage } = await import('@/app/client/enquiries/page');
const { default: ClientConsultationsPage } = await import('@/app/client/consultations/page');
const { default: ClientSavedResourcesPage } = await import('@/app/client/saved-resources/page');
const { default: ClientProfilePage } = await import('@/app/client/profile/page');

let supabase: FakeSupabase;

function findSuspenseChild(node: unknown): ReactElement | null {
  if (!node || typeof node !== 'object') return null;
  const element = node as { type?: unknown; props?: { children?: unknown } };
  if (typeof element.type === 'function' && element.type.name?.endsWith('Content') || element.type && typeof element.type === 'function' && element.type.name === 'Dashboard') {
    return element as ReactElement;
  }
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findSuspenseChild(child);
      if (found) return found;
    }
  } else if (children) {
    return findSuspenseChild(children);
  }
  return null;
}

beforeEach(() => {
  calls.length = 0;
  supabase = fakeSupabase();
  client.current = supabase;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('getClientPortalData server auth guard', () => {
  it('denies unauthenticated requests even when NODE_ENV is development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });

    await expect(getClientPortalData()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('denies unconfirmed accounts and unconfigured Supabase', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: unconfirmedUser }, error: null });
    await expect(getClientPortalData()).rejects.toThrow(new RedirectSignal('/login'));

    client.current = null;
    await expect(getClientPortalData()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('returns sample data only in explicit local demo mode after session verification', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('PORTAL_DEMO_MODE', 'true');
    const data = await getClientPortalData();

    expect(supabase.auth.getUser).toHaveBeenCalledTimes(1);
    expect(data).toEqual(sampleClientPortalData);
    expect(data.source).toBe('sample');
    vi.stubEnv('PORTAL_DEMO_MODE', '');
  });

  it('never returns sample data in production, even if the demo flag is set', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('PORTAL_DEMO_MODE', 'true');
    const data = await getClientPortalData();

    expect(supabase.auth.getUser).toHaveBeenCalledTimes(1);
    expect(data.source).toBe('live');
    expect(data.profile).toEqual({ status: 'unavailable' });
    expect(data.enquiries).toEqual({ status: 'unavailable' });
    expect(data.consultations).toEqual({ status: 'unavailable' });
    expect(data.savedResources).toEqual({ status: 'unavailable' });
    vi.stubEnv('PORTAL_DEMO_MODE', '');
  });
});

describe('updateProfile server action auth guard', () => {
  it('rejects unauthenticated requests before validating form data', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });

    const invalidForm = new FormData();
    await expect(updateProfile({ status: 'idle' }, invalidForm)).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('validates fields for signed-in users and strips non-editable fields', async () => {
    const invalidForm = new FormData();
    invalidForm.set('firstName', '');
    invalidForm.set('lastName', 'Taylor');
    invalidForm.set('organisation', 'Example Institute');

    const result = await updateProfile({ status: 'idle' }, invalidForm);
    expect(result).toEqual({
      status: 'invalid',
      errors: { firstName: 'First name is required.' },
      values: { firstName: '', lastName: 'Taylor', organisation: 'Example Institute' },
    });
  });

  it('returns unavailable for valid submissions when signed in before DB persistence is wired', async () => {
    const validForm = new FormData();
    validForm.set('firstName', 'Alex');
    validForm.set('lastName', 'Taylor');
    validForm.set('organisation', 'Example Institute');
    validForm.set('role', 'admin');
    validForm.set('email', 'spoof@example.com');

    const result = await updateProfile({ status: 'idle' }, validForm);
    expect(result).toEqual({
      status: 'unavailable',
      values: { firstName: 'Alex', lastName: 'Taylor', organisation: 'Example Institute' },
    });
  });
});

describe('all client portal pages independently enforce requireUser()', () => {
  const pages = [
    { route: '/client', Component: ClientPortalPage },
    { route: '/client/enquiries', Component: ClientEnquiriesPage },
    { route: '/client/consultations', Component: ClientConsultationsPage },
    { route: '/client/saved-resources', Component: ClientSavedResourcesPage },
    { route: '/client/profile', Component: ClientProfilePage },
  ];

  it.each(pages)('denies guest access on $route even if proxy is bypassed', async ({ Component }) => {
    vi.stubEnv('NODE_ENV', 'development');
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });

    const tree = Component();
    const guardedChild = findSuspenseChild(tree);
    expect(guardedChild).not.toBeNull();

    const asyncComponent = guardedChild!.type as () => Promise<ReactElement>;
    await expect(asyncComponent()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it.each(pages)('renders $route for an authenticated user', async ({ Component }) => {
    vi.stubEnv('NODE_ENV', 'production');
    supabase.auth.getUser.mockResolvedValue({ data: { user: confirmedUser }, error: null });

    const tree = Component();
    const guardedChild = findSuspenseChild(tree);
    expect(guardedChild).not.toBeNull();

    const asyncComponent = guardedChild!.type as () => Promise<ReactElement>;
    const rendered = await asyncComponent();
    expect(rendered).toBeTruthy();
    expect(supabase.auth.getUser).toHaveBeenCalled();
  });
});
