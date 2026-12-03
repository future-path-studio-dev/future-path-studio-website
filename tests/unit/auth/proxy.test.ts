import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, type FakeSupabase } from '../support/fakeSupabase';

// Session refresh and optimistic route protection in proxy.ts.
type CookieAdapter = {
  getAll: () => unknown;
  setAll: (cookies: { name: string; value: string; options: object }[], headers: Record<string, string>) => void;
};

let supabase: FakeSupabase;
let adapter: CookieAdapter | undefined;
let onGetClaims: (() => void) | undefined;

vi.mock('@supabase/ssr', () => ({
  createServerClient: (...args: [string, string, { cookies: CookieAdapter }]) => {
    const options = args[2];
    adapter = options.cookies;
    return {
      auth: {
        getClaims: async () => {
          onGetClaims?.();
          return supabase.auth.getClaims();
        },
      },
    };
  },
}));

const { isProtectedPath, updateSession } = await import('@/lib/supabase/proxy');
const { proxy } = await import('@/proxy');

const request = (path: string) => new NextRequest(new URL(path, 'http://localhost:3000'));

beforeEach(() => {
  supabase = fakeSupabase();
  adapter = undefined;
  onGetClaims = undefined;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

const isRedirectToLogin = (response: Response) =>
  response.status === 307 && new URL(response.headers.get('location') ?? '').pathname === '/login';

describe('isProtectedPath', () => {
  it('matches /client and /admin and their sub-paths only', () => {
    expect(isProtectedPath('/client')).toBe(true);
    expect(isProtectedPath('/client/enquiries')).toBe(true);
    expect(isProtectedPath('/admin')).toBe(true);
    expect(isProtectedPath('/clientele')).toBe(false);
    expect(isProtectedPath('/login')).toBe(false);
  });
});

describe('updateSession', () => {
  it('redirects unauthenticated visitors away from /client', async () => {
    supabase.auth.getClaims.mockResolvedValueOnce({ data: null, error: null });
    expect(isRedirectToLogin(await updateSession(request('/client')))).toBe(true);
  });

  it('redirects when the session has expired and cannot be refreshed', async () => {
    supabase.auth.getClaims.mockResolvedValueOnce({ data: null, error: authError('session_expired', 403) });
    const response = await updateSession(request('/admin?tab=users'));
    expect(isRedirectToLogin(response)).toBe(true);
    // Does not echo the requested URL into the redirect.
    expect(new URL(response.headers.get('location') ?? '').search).toBe('');
  });

  it('lets an authenticated visitor through', async () => {
    const response = await updateSession(request('/client'));
    expect(response.status).toBe(200);
    expect(response.headers.get('location')).toBeNull();
  });

  it('does not block public auth pages for guests', async () => {
    supabase.auth.getClaims.mockResolvedValueOnce({ data: null, error: null });
    expect((await updateSession(request('/login'))).status).toBe(200);
  });

  it('writes refreshed session cookies with no-cache headers', async () => {
    onGetClaims = () =>
      adapter?.setAll([{ name: 'sb-example-auth-token', value: 'refreshed', options: { path: '/' } }], {
        'Cache-Control': 'private, no-cache, no-store, must-revalidate, max-age=0',
      });
    const response = await updateSession(request('/client'));
    expect(response.cookies.get('sb-example-auth-token')?.value).toBe('refreshed');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('keeps cookie changes (for example cleared tokens) on the login redirect', async () => {
    onGetClaims = () => adapter?.setAll([{ name: 'sb-example-auth-token', value: '', options: { maxAge: 0 } }], {});
    supabase.auth.getClaims.mockResolvedValueOnce({ data: null, error: authError('refresh_token_not_found', 400) });
    const response = await updateSession(request('/client'));
    expect(isRedirectToLogin(response)).toBe(true);
    expect(response.cookies.get('sb-example-auth-token')?.value).toBe('');
  });

  it('fails closed on protected paths when Supabase is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(isRedirectToLogin(await updateSession(request('/client')))).toBe(true);
    expect((await updateSession(request('/login'))).status).toBe(200);
  });

  it('fails closed when session verification throws', async () => {
    supabase.auth.getClaims.mockRejectedValueOnce(new Error('JWKS fetch failed'));
    expect(isRedirectToLogin(await updateSession(request('/client')))).toBe(true);
  });
});

describe('proxy', () => {
  it('stops token-bearing pages from leaking their URL through the Referer header', async () => {
    expect((await proxy(request('/auth/confirm?token_hash=abc&type=email'))).headers.get('referrer-policy')).toBe('no-referrer');
    expect((await proxy(request('/reset-password?token_hash=abc&type=recovery'))).headers.get('referrer-policy')).toBe('no-referrer');
    expect((await proxy(request('/login'))).headers.get('referrer-policy')).toBeNull();
  });
});
