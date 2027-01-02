import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

// Server-side guards used by protected pages, Server Actions and data access.
// `client.current` is the per-request cookie client. If code under test ever
// asks for a second client in the same request it gets `client.second`, so a
// test can prove the role check reuses the verified user's client.
const client: { current: FakeSupabase | null; second: FakeSupabase | null } = { current: null, second: null };
let clientsCreated = 0;
// Order in which the request boundary and the session read happen.
const calls: string[] = [];
const connection = vi.hoisted(() => ({ impl: async () => {} }));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    calls.push('createSupabaseServerClient');
    clientsCreated += 1;
    return clientsCreated > 1 && client.second ? client.second : client.current;
  },
}));
vi.mock('next/server', () => ({
  connection: () => {
    calls.push('connection');
    return connection.impl();
  },
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

const { getCurrentUser, requireAdmin, requireUser } = await import('@/features/auth/session');

let supabase: FakeSupabase;

/** The database reports this user as an administrator (profiles.role = 'admin'). */
function isAdminInDatabase(target: FakeSupabase = supabase) {
  target.rpc.mockResolvedValue({ data: true, error: null });
}

beforeEach(() => {
  calls.length = 0;
  clientsCreated = 0;
  connection.impl = async () => {};
  supabase = fakeSupabase();
  client.current = supabase;
  client.second = null;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('getCurrentUser', () => {
  it('returns the verified user with least-privilege role', async () => {
    expect(await getCurrentUser()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'client' });
    // Verified with the Auth server, not read from the cookie alone.
    expect(supabase.auth.getUser).toHaveBeenCalled();
    // The role came from the database, not from a default.
    expect(supabase.rpc).toHaveBeenCalledWith('is_admin');
  });

  it('returns null when Supabase is not configured', async () => {
    client.current = null;
    expect(await getCurrentUser()).toBeNull();
  });

  it('returns null for an expired or revoked session, without checking the role', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_expired', 403) });
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('does not treat an account awaiting email confirmation as authenticated', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: unconfirmedUser }, error: null });
    expect(await getCurrentUser()).toBeNull();
  });

  it('fails closed when the Auth server cannot be reached', async () => {
    supabase.auth.getUser.mockRejectedValueOnce(new Error('network down'));
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('ignores role claims in user-editable metadata', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, user_metadata: { role: 'admin' } } },
      error: null,
    });
    expect((await getCurrentUser())?.role).toBe('client');
  });
});

describe('administrator role resolution', () => {
  it('resolves a confirmed user the database reports as admin to admin', async () => {
    isAdminInDatabase();
    expect(await getCurrentUser()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'admin' });
  });

  it('resolves a confirmed client to client', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect((await getCurrentUser())?.role).toBe('client');
  });

  it.each([
    ['null (no answer)', { data: null, error: null }],
    ['an unexpected value', { data: 'true', error: null }],
    ['an error', { data: null, error: { code: '42501', message: 'permission denied' } }],
  ])('keeps a user whose role check returns %s signed in as a client', async (_label, result) => {
    supabase.rpc.mockResolvedValueOnce(result);
    expect(await getCurrentUser()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'client' });
  });

  it('keeps a user whose role check throws signed in as a client', async () => {
    supabase.rpc.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await getCurrentUser()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'client' });
  });

  it('never runs the role check for a guest', async () => {
    isAdminInDatabase();
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('never runs the role check for an unconfirmed user', async () => {
    isAdminInDatabase();
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: unconfirmedUser }, error: null });
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('cannot be granted admin through user_metadata', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, user_metadata: { role: 'admin', is_admin: true } } },
      error: null,
    });
    expect((await getCurrentUser())?.role).toBe('client');
  });

  it('cannot be granted admin through app_metadata', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, app_metadata: { role: 'admin', roles: ['admin'] } } },
      error: null,
    });
    expect((await getCurrentUser())?.role).toBe('client');
  });

  it('checks the role with the verified user\'s own client, never a second one', async () => {
    // A second client would be told "admin"; the verified client says "client".
    const second = fakeSupabase();
    isAdminInDatabase(second);
    client.second = second;

    expect((await getCurrentUser())?.role).toBe('client');
    expect(clientsCreated).toBe(1);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(second.rpc).not.toHaveBeenCalled();
    // The role check runs after the session has been verified.
    expect(supabase.auth.getUser.mock.invocationCallOrder[0]).toBeLessThan(supabase.rpc.mock.invocationCallOrder[0]);
  });

  it('reflects a demotion on the next request', async () => {
    supabase.rpc
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: false, error: null });
    expect((await requireAdmin()).role).toBe('admin');
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });
});

// Regression: with Cache Components and partialPrefetching, the App Shell
// prefetch prerender resolves cookies(), and the Supabase SDK then reads
// Date.now(), which Next.js rejects during prerendering ("Blocking Route").
describe('request-time boundary', () => {
  it('waits for the incoming request before reading the session', async () => {
    await getCurrentUser();
    expect(calls).toEqual(['connection', 'createSupabaseServerClient']);
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
  });

  it('never reads cookies or contacts Supabase while prerendering', async () => {
    // During a prerender connection() never resolves; Next.js abandons the render.
    connection.impl = () => new Promise<void>(() => {});
    const pending = getCurrentUser();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toEqual(['connection']);
    expect(supabase.auth.getUser).not.toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();
    void pending;
  });

  it('verifies every request separately rather than reusing an earlier user', async () => {
    expect((await getCurrentUser())?.id).toBe(confirmedUser.id);
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(2);
  });

  it('does not carry an administrator\'s session or role into a later request', async () => {
    const otherUser = { ...confirmedUser, id: '22222222-2222-2222-2222-222222222222', email: 'other@example.com' };
    supabase.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
    expect(await getCurrentUser()).toMatchObject({ id: confirmedUser.id, role: 'admin' });

    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: otherUser }, error: null });
    expect(await getCurrentUser()).toEqual({ id: otherUser.id, email: otherUser.email, role: 'client' });
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(2);
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });
});

describe('requireUser', () => {
  it('redirects unauthenticated visitors to /login', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    await expect(requireUser()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('returns the signed-in user', async () => {
    expect((await requireUser()).id).toBe(confirmedUser.id);
  });

  it('still lets a client in when the role check fails', async () => {
    supabase.rpc.mockRejectedValueOnce(new Error('network down'));
    expect(await requireUser()).toMatchObject({ id: confirmedUser.id, role: 'client' });
  });
});

describe('requireAdmin', () => {
  it('redirects unauthenticated visitors to /login', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/login'));
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('redirects an unconfirmed user to /login, even if the database would say admin', async () => {
    isAdminInDatabase();
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: unconfirmedUser }, error: null });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('lets a verified administrator through', async () => {
    isAdminInDatabase();
    expect(await requireAdmin()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'admin' });
  });

  it('redirects a client away from admin pages and operations', async () => {
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
  });

  it('redirects to /client when the role check fails', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202', message: 'function not found' } });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
  });

  it('cannot be bypassed with role values in app or user metadata', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, user_metadata: { role: 'admin' }, app_metadata: { role: 'admin' } } },
      error: null,
    });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
  });
});
