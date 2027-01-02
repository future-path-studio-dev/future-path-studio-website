import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Isolation guarantees of the cookie-less client used for email links, tested
// against the real supabase-js client. The network is a stubbed fetch, and
// next/headers throws so any attempt to read or write cookies fails the test.

vi.mock('next/headers', () => ({
  cookies: () => {
    throw new Error('the isolated client must never touch request cookies');
  },
}));

const { createIsolatedSupabaseClient } = await import('@/lib/supabase/server');

const SUPABASE_URL = 'https://isolation-test.supabase.co';
type Call = { url: string; method: string; auth: string | null; body: unknown };
let calls: Call[];
let logoutStatus: number;

function sessionFor(tokenHash: string) {
  const id = tokenHash.slice(-1); // "…A" → "A"
  return {
    access_token: `access-${id}`,
    refresh_token: `refresh-${id}`,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: `user-${id}`, aud: 'authenticated', email: `${id}@example.com`, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}

beforeEach(() => {
  calls = [];
  logoutStatus = 204;
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init?.method ?? 'GET', auth: headers.get('Authorization'), body });
    // Simulate network latency so concurrent requests interleave.
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (url.startsWith(`${SUPABASE_URL}/auth/v1/verify`)) {
      return Response.json(sessionFor((body as { token_hash: string }).token_hash));
    }
    if (url.startsWith(`${SUPABASE_URL}/auth/v1/logout`)) {
      return logoutStatus === 204 ? new Response(null, { status: 204 }) : Response.json({ code: 'unexpected_failure', msg: 'boom' }, { status: logoutStatus });
    }
    return Response.json({ msg: 'unexpected call' }, { status: 500 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createIsolatedSupabaseClient', () => {
  it('creates a new client every time', () => {
    expect(createIsolatedSupabaseClient()).not.toBe(createIsolatedSupabaseClient());
  });

  it('returns null without configuration', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(createIsolatedSupabaseClient()).toBeNull();
  });

  it('keeps a verified session in its own memory only, never in another client', async () => {
    const a = createIsolatedSupabaseClient()!;
    const b = createIsolatedSupabaseClient()!;
    await a.auth.verifyOtp({ type: 'recovery', token_hash: 'pkce_hashA' });
    expect((await a.auth.getSession()).data.session?.access_token).toBe('access-A');
    expect((await b.auth.getSession()).data.session).toBeNull();
    // A client created afterwards starts empty: nothing is kept at module level.
    expect((await createIsolatedSupabaseClient()!.auth.getSession()).data.session).toBeNull();
  });

  it('does not mix sessions between concurrent requests', async () => {
    const clients = ['A', 'B', 'C'].map(() => createIsolatedSupabaseClient()!);
    await Promise.all(clients.map((client, i) => client.auth.verifyOtp({ type: 'email', token_hash: `pkce_hash${'ABC'[i]}` })));
    const tokens = await Promise.all(clients.map(async (client) => (await client.auth.getSession()).data.session?.access_token));
    expect(tokens).toEqual(['access-A', 'access-B', 'access-C']);
  });

  it('does not refresh tokens in the background', async () => {
    const client = createIsolatedSupabaseClient()!;
    await client.auth.verifyOtp({ type: 'recovery', token_hash: 'pkce_hashA' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.filter((call) => call.url.includes('grant_type=refresh_token'))).toHaveLength(0);
  });

  it('local sign-out revokes only its own session and clears it from memory', async () => {
    const client = createIsolatedSupabaseClient()!;
    await client.auth.verifyOtp({ type: 'email', token_hash: 'pkce_hashA' });
    expect((await client.auth.signOut({ scope: 'local' })).error).toBeNull();
    const logout = calls.find((call) => call.url.includes('/auth/v1/logout'))!;
    expect(new URL(logout.url).searchParams.get('scope')).toBe('local');
    expect(logout.auth).toBe('Bearer access-A');
    expect((await client.auth.getSession()).data.session).toBeNull();
  });

  // The provider relies on this behaviour to detect a failed global sign-out.
  it('reports a failed global sign-out and keeps the session, so the caller must handle it', async () => {
    const client = createIsolatedSupabaseClient()!;
    await client.auth.verifyOtp({ type: 'recovery', token_hash: 'pkce_hashA' });
    logoutStatus = 500;
    expect((await client.auth.signOut({ scope: 'global' })).error).not.toBeNull();
    expect((await client.auth.getSession()).data.session).not.toBeNull();
  });
});
