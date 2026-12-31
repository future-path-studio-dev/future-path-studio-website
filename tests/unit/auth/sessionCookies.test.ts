import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// S3: the Supabase session cookies are HttpOnly, SameSite=Lax, Path=/ and
// (in production builds) Secure. These tests run the REAL @supabase/ssr through
// this app's server client and proxy; only the network (fetch) and the Next.js
// cookie store are replaced, so they check the options the library actually
// writes, including every chunk of a large session and the cookies it clears.

type SetCall = { name: string; value: string; options: Record<string, unknown> };
const store = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  sets: [] as { name: string; value: string; options: Record<string, unknown> }[],
}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [...store.jar].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      store.sets.push({ name, value, options });
      if (options?.maxAge === 0) store.jar.delete(name);
      else store.jar.set(name, value);
    },
  }),
}));

const { createSupabaseServerClient } = await import('@/lib/supabase/server');
const { updateSession } = await import('@/lib/supabase/proxy');
const { sessionCookieOptions } = await import('@/lib/supabase/cookies');

const URL_ = 'https://example.supabase.co';
const COOKIE = 'sb-example-auth-token';
const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = () => Math.floor(Date.now() / 1000);
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', email: 'client@example.com', email_confirmed_at: '2026-11-01T00:00:00Z', app_metadata: {}, user_metadata: {}, created_at: '2026-11-01T00:00:00Z' };

function jwt(expiresAt: number, padding = 0) {
  return [
    b64({ alg: 'HS256', typ: 'JWT' }),
    b64({ sub: user.id, role: 'authenticated', aud: 'authenticated', exp: expiresAt, iat: expiresAt - 3600, pad: 'x'.repeat(padding) }),
    Buffer.from('test-signature').toString('base64url'), // never checked: HS256 tokens are verified by getUser()
  ].join('.');
}
function session(expiresAt = now() + 3600, padding = 0) {
  return { access_token: jwt(expiresAt, padding), refresh_token: 'refresh-token-value', token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, user };
}

let tokenPadding: number;
let calls: string[];

beforeEach(() => {
  store.jar.clear();
  store.sets = [];
  calls = [];
  tokenPadding = 0;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === '/auth/v1/token') return Response.json(session(now() + 3600, tokenPadding));
    if (url.pathname === '/auth/v1/user') return Response.json(user);
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    return Response.json({ msg: 'unexpected' }, { status: 500 });
  });
});

/** Let @supabase/ssr flush its deferred cookie writes. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

function expectHardened(sets: SetCall[], secure: boolean) {
  expect(sets.length).toBeGreaterThan(0);
  for (const set of sets) {
    expect(set.name.startsWith(COOKIE)).toBe(true);
    expect(set.options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/', secure });
  }
}

describe('sessionCookieOptions', () => {
  it('is HttpOnly and SameSite=Lax; Secure only in production', () => {
    expect(sessionCookieOptions()).toEqual({ httpOnly: true, secure: false, sameSite: 'lax', path: '/' });
    vi.stubEnv('NODE_ENV', 'production');
    expect(sessionCookieOptions()).toEqual({ httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
  });
});

describe('server client (sign-in and sign-out through @supabase/ssr)', () => {
  it('writes the session cookie HttpOnly after sign-in', async () => {
    const supabase = (await createSupabaseServerClient())!;
    const { error } = await supabase.auth.signInWithPassword({ email: 'client@example.com', password: 'CorrectHorse1' });
    expect(error).toBeNull();
    await settle();
    expectHardened(store.sets, false);
    expect(store.sets.find((s) => s.name === COOKIE)?.options.maxAge).toBe(400 * 24 * 60 * 60);
  });

  it('marks the cookie Secure in a production build', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const supabase = (await createSupabaseServerClient())!;
    await supabase.auth.signInWithPassword({ email: 'client@example.com', password: 'CorrectHorse1' });
    await settle();
    expectHardened(store.sets, true);
  });

  it('hardens every chunk of a large session', async () => {
    tokenPadding = 6000;
    const supabase = (await createSupabaseServerClient())!;
    await supabase.auth.signInWithPassword({ email: 'client@example.com', password: 'CorrectHorse1' });
    await settle();
    const names = store.sets.filter((s) => s.options.maxAge !== 0).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining([`${COOKIE}.0`, `${COOKIE}.1`]));
    expectHardened(store.sets, false);
  });

  it('clears the cookies with the same options on sign-out', async () => {
    const supabase = (await createSupabaseServerClient())!;
    await supabase.auth.signInWithPassword({ email: 'client@example.com', password: 'CorrectHorse1' });
    await settle();
    store.sets = [];
    await supabase.auth.signOut({ scope: 'local' });
    await settle();
    expect(store.sets.length).toBeGreaterThan(0);
    for (const set of store.sets) expect(set.options).toMatchObject({ maxAge: 0, httpOnly: true, sameSite: 'lax', path: '/' });
    expect(store.jar.size).toBe(0);
  });
});

describe('proxy session refresh (updateSession through @supabase/ssr)', () => {
  it('refreshes an expired session and returns HttpOnly Set-Cookie headers', async () => {
    const expired = `base64-${Buffer.from(JSON.stringify(session(now() - 60))).toString('base64url')}`;
    const request = new NextRequest(new URL('/client', 'http://localhost:3000'), { headers: { cookie: `${COOKIE}=${expired}` } });
    const response = await updateSession(request);
    expect(calls.some((c) => c.startsWith('/auth/v1/token?grant_type=refresh_token'))).toBe(true);
    expect(response.status).toBe(200); // refreshed, so not redirected to /login
    const setCookies = response.headers.getSetCookie().filter((c) => c.startsWith(COOKIE));
    expect(setCookies.length).toBeGreaterThan(0);
    for (const cookie of setCookies) {
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*SameSite=lax/i);
      expect(cookie).toMatch(/;\s*Path=\//i);
      expect(cookie).not.toMatch(/;\s*Secure/i); // test build, not production
    }
    expect(response.headers.get('cache-control') ?? '').toMatch(/no-store|private/);
  });

  it('adds Secure to refreshed cookies in a production build', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const expired = `base64-${Buffer.from(JSON.stringify(session(now() - 60))).toString('base64url')}`;
    const request = new NextRequest(new URL('/client', 'http://localhost:3000'), { headers: { cookie: `${COOKIE}=${expired}` } });
    const response = await updateSession(request);
    const setCookies = response.headers.getSetCookie().filter((c) => c.startsWith(COOKIE));
    expect(setCookies.length).toBeGreaterThan(0);
    for (const cookie of setCookies) expect(cookie).toMatch(/;\s*Secure/i);
  });
});
