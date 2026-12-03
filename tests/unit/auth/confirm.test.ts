import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, type FakeSupabase } from '../support/fakeSupabase';

// Email confirmation and password recovery link handler (/auth/confirm).
const client: { current: FakeSupabase | null } = { current: null };

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client.current,
}));

const { GET } = await import('@/app/(auth)/auth/confirm/route');
const { safeNext } = await import('@/features/auth/redirects');

let supabase: FakeSupabase;

beforeEach(() => {
  supabase = fakeSupabase();
  client.current = supabase;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

async function visit(query: string) {
  const response = await GET(new NextRequest(new URL(`/auth/confirm${query}`, 'http://localhost:3000')));
  const location = new URL(response.headers.get('location') ?? '');
  return { status: response.status, origin: location.origin, path: location.pathname, cacheControl: response.headers.get('cache-control') };
}

describe('email confirmation', () => {
  it('verifies a sign-up link and sends the user to the client portal', async () => {
    const result = await visit('?token_hash=abc&type=signup');
    expect(supabase.auth.verifyOtp).toHaveBeenCalledWith({ type: 'signup', token_hash: 'abc' });
    expect(result).toMatchObject({ status: 307, path: '/client', cacheControl: 'private, no-store' });
  });

  it('sends a recovery link to the reset password page', async () => {
    expect((await visit('?token_hash=abc&type=recovery')).path).toBe('/reset-password');
  });

  it('exchanges a PKCE code from the default email templates', async () => {
    const result = await visit('?code=pkce-code&next=%2Freset-password');
    expect(supabase.auth.exchangeCodeForSession).toHaveBeenCalledWith('pkce-code');
    expect(result.path).toBe('/reset-password');
  });

  it('shows the link error page for an expired or used link', async () => {
    supabase.auth.verifyOtp.mockResolvedValueOnce({ data: { user: null as never, session: null as never }, error: authError('otp_expired', 403) });
    expect((await visit('?token_hash=old&type=signup')).path).toBe('/auth/error');
  });

  it('rejects unknown link types and missing parameters', async () => {
    expect((await visit('?token_hash=abc&type=bogus')).path).toBe('/auth/error');
    expect((await visit('')).path).toBe('/auth/error');
    expect(supabase.auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('fails safely when Supabase is not configured', async () => {
    client.current = null;
    expect((await visit('?token_hash=abc&type=signup')).path).toBe('/auth/error');
  });

  it('ignores off-site "next" destinations (no open redirect)', async () => {
    for (const next of ['//evil.example', 'https://evil.example', '/\\evil.example', '/client/../../evil', '/login']) {
      const result = await visit(`?token_hash=abc&type=signup&next=${encodeURIComponent(next)}`);
      expect(result.origin).toBe('http://localhost:3000');
      expect(result.path).toBe('/client');
    }
  });
});

describe('safeNext', () => {
  it('allows only portal and reset paths', () => {
    expect(safeNext('/client')).toBe('/client');
    expect(safeNext('/client/enquiries')).toBe('/client/enquiries');
    expect(safeNext('/reset-password')).toBe('/reset-password');
    expect(safeNext('/clientele')).toBeNull();
    expect(safeNext(null)).toBeNull();
  });
});
