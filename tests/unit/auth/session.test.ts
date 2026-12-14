import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

// Server-side guards used by protected pages, Server Actions and data access.
const client: { current: FakeSupabase | null } = { current: null };
// Order in which the request boundary and the session read happen.
const calls: string[] = [];
const connection = vi.hoisted(() => ({ impl: async () => {} }));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    calls.push('createSupabaseServerClient');
    return client.current;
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

beforeEach(() => {
  calls.length = 0;
  connection.impl = async () => {};
  supabase = fakeSupabase();
  client.current = supabase;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('getCurrentUser', () => {
  it('returns the verified user with least-privilege role', async () => {
    expect(await getCurrentUser()).toEqual({ id: confirmedUser.id, email: confirmedUser.email, role: 'client' });
    // Verified with the Auth server, not read from the cookie alone.
    expect(supabase.auth.getUser).toHaveBeenCalled();
  });

  it('returns null when Supabase is not configured', async () => {
    client.current = null;
    expect(await getCurrentUser()).toBeNull();
  });

  it('returns null for an expired or revoked session', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_expired', 403) });
    expect(await getCurrentUser()).toBeNull();
  });

  it('does not treat an account awaiting email confirmation as authenticated', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: unconfirmedUser }, error: null });
    expect(await getCurrentUser()).toBeNull();
  });

  it('fails closed when the Auth server cannot be reached', async () => {
    supabase.auth.getUser.mockRejectedValueOnce(new Error('network down'));
    expect(await getCurrentUser()).toBeNull();
  });

  it('ignores role claims in user-editable metadata', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, user_metadata: { role: 'admin' } } },
      error: null,
    });
    expect((await getCurrentUser())?.role).toBe('client');
  });
});

// Regression: with Cache Components and partialPrefetching, the App Shell
// prefetch prerender resolves cookies(), and the Supabase SDK then reads
// Date.now(), which Next.js rejects during prerendering ("Blocking Route").
describe('request-time boundary', () => {
  it('waits for the incoming request before reading the session', async () => {
    await getCurrentUser();
    expect(calls).toEqual(['connection', 'createSupabaseServerClient']);
  });

  it('never reads cookies or contacts the Auth server while prerendering', async () => {
    // During a prerender connection() never resolves; Next.js abandons the render.
    connection.impl = () => new Promise<void>(() => {});
    const pending = getCurrentUser();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toEqual(['connection']);
    expect(supabase.auth.getUser).not.toHaveBeenCalled();
    void pending;
  });

  it('verifies every request separately rather than reusing an earlier user', async () => {
    expect((await getCurrentUser())?.id).toBe(confirmedUser.id);
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    expect(await getCurrentUser()).toBeNull();
    expect(supabase.auth.getUser).toHaveBeenCalledTimes(2);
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
});

describe('requireAdmin', () => {
  it('redirects unauthenticated visitors to /login', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/login'));
  });

  it('redirects a client away from admin pages and operations', async () => {
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
  });

  it('cannot be bypassed with role values in app or user metadata while role resolution is blocked', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { ...confirmedUser, user_metadata: { role: 'admin' }, app_metadata: { role: 'admin' } } },
      error: null,
    });
    await expect(requireAdmin()).rejects.toThrow(new RedirectSignal('/client'));
  });
});
