/* eslint-disable @typescript-eslint/no-unused-vars -- named parameters give the mocks the SDK's call signatures. */
import { vi } from 'vitest';

// Minimal stand-in for the Supabase auth client. Each method resolves like the
// real SDK ({ data, error }) and can be overridden per test. No network calls.

export const confirmedUser = {
  id: '11111111-1111-1111-1111-111111111111',
  email: 'client@example.com',
  email_confirmed_at: '2026-11-01T00:00:00Z',
  user_metadata: {},
  app_metadata: {},
};

export const unconfirmedUser = { ...confirmedUser, email_confirmed_at: undefined };

/** Shaped like the SDK's AuthApiError: callers branch on `code` and `status`. */
export function authError(code: string, status = 400, message = code) {
  return Object.assign(new Error(message), { name: 'AuthApiError', code, status, __isAuthError: true });
}

export function fakeSupabase() {
  const auth = {
    signInWithPassword: vi.fn(async (_input: { email: string; password: string }) => ({
      data: { user: confirmedUser as typeof confirmedUser | typeof unconfirmedUser | null, session: {} as object | null },
      error: null as unknown,
    })),
    signUp: vi.fn(async (_input: unknown) => ({
      data: { user: { ...unconfirmedUser, identities: [{}] }, session: null as object | null },
      error: null as unknown,
    })),
    resetPasswordForEmail: vi.fn(async (_email: string, _options?: unknown) => ({ data: {}, error: null as unknown })),
    getUser: vi.fn(async () => ({
      data: { user: confirmedUser as typeof confirmedUser | typeof unconfirmedUser | null },
      error: null as unknown,
    })),
    updateUser: vi.fn(async (_input: unknown) => ({ data: { user: confirmedUser }, error: null as unknown })),
    signOut: vi.fn(async (_options?: unknown) => ({ error: null as unknown })),
    verifyOtp: vi.fn(async (_input: unknown) => ({ data: { user: confirmedUser, session: {} }, error: null as unknown })),
    exchangeCodeForSession: vi.fn(async (_code: string) => ({ data: { user: confirmedUser, session: {} }, error: null as unknown })),
    getClaims: vi.fn(async () => ({
      data: { claims: { sub: confirmedUser.id } } as { claims: { sub: string } } | null,
      error: null as unknown,
    })),
  };
  // public.is_admin(). Resolves like PostgREST ({ data, error }); defaults to
  // an ordinary client. `data` is unknown so tests can return unexpected values.
  const rpc = vi.fn(async (_fn: 'is_admin') => ({ data: false as unknown, error: null as unknown }));
  return { auth, rpc };
}

export type FakeSupabase = ReturnType<typeof fakeSupabase>;

/** next/navigation's redirect() throws; tests assert on this error. */
export class RedirectSignal extends Error {
  constructor(public readonly url: string) {
    super(`NEXT_REDIRECT:${url}`);
  }
}

export function formData(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
