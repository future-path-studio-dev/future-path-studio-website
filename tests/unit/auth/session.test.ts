import { resolveRole } from '@/features/auth/roles';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

// Server-side guards used by protected pages, Server Actions and data access.
const client: { current: FakeSupabase | null } = { current: null };

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client.current,
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

const { getCurrentUser, requireAdmin, requireUser } = await import('@/features/auth/session');

let supabase: FakeSupabase;

beforeEach(() => {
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

describe('database role resolution security', () => {
  it('recognises an admin role verified from the profiles table', async () => {
    supabase.setProfileRole('admin');
    expect((await getCurrentUser())?.role).toBe('admin');
  });

  it('looks up the profile using the authenticated user ID', async () => {
    await getCurrentUser();
    expect(supabase.getQueriedProfileId()).toBe(confirmedUser.id);
  });

  it('defaults to client when the profile is missing', async () => {
    supabase.setProfileRole(null);
    expect((await getCurrentUser())?.role).toBe('client');
  });

  it('fails closed when the profiles database query returns an error', async () => {
    supabase.setProfileError(new Error('database unavailable'));
    expect((await getCurrentUser())?.role).toBe('client');
  });

  it('reflects an admin demotion on a subsequent database role resolution', async () => {
    supabase.setProfileRole('admin');
    expect(await resolveRole(confirmedUser.id)).toBe('admin');

    supabase.setProfileRole('client');
    expect(await resolveRole(confirmedUser.id)).toBe('client');
  });

  it('rejects an unexpected profile role', async () => {
    supabase.setProfileRole('superadmin');
    expect((await getCurrentUser())?.role).toBe('client');
  });
});
