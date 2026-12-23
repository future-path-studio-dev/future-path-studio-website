/* eslint-disable @typescript-eslint/no-unused-vars -- named parameters give the mocks the SDK's call signatures. */
import { vi } from 'vitest';

export const confirmedUser = {
  id: '11111111-1111-1111-1111-111111111111',
  email: 'client@example.com',
  email_confirmed_at: '2026-11-01T00:00:00Z',
  user_metadata: {},
  app_metadata: {},
};

export const unconfirmedUser = {
  ...confirmedUser,
  email_confirmed_at: undefined,
};

export function authError(code: string, status = 400, message = code) {
  return Object.assign(new Error(message), {
    name: 'AuthApiError',
    code,
    status,
    __isAuthError: true,
  });
}

export function fakeSupabase() {
  let profileRole: string | null = 'client';
  let profileError: unknown = null;

  const profileQuery = {
    maybeSingle: vi.fn(async () => ({
      data: profileError || profileRole === null ? null : { role: profileRole },
      error: profileError,
    })),
  };

  let queriedProfileId: string | null = null;

  const profileFilter = {
    eq: vi.fn((column: string, value: string) => {
      if (column === 'id') queriedProfileId = value;
      return profileQuery;
    }),
  };

  const profileSelection = {
    select: vi.fn((_columns: string) => profileFilter),
  };

  const auth = {
    signInWithPassword: vi.fn(async (_input: { email: string; password: string }) => ({
      data: { user: confirmedUser as typeof confirmedUser | typeof unconfirmedUser | null, session: {} as object | null },
      error: null as unknown,
    })),
    signUp: vi.fn(async (_input: unknown) => ({
      data: { user: { ...unconfirmedUser, identities: [{}] }, session: null as object | null },
      error: null as unknown,
    })),
    resetPasswordForEmail: vi.fn(async (_email: string, _options?: unknown) => ({
      data: {},
      error: null as unknown,
    })),
    getUser: vi.fn(async () => ({
      data: { user: confirmedUser as typeof confirmedUser | typeof unconfirmedUser | null },
      error: null as unknown,
    })),
    updateUser: vi.fn(async (_input: unknown) => ({
      data: { user: confirmedUser },
      error: null as unknown,
    })),
    signOut: vi.fn(async (_options?: unknown) => ({ error: null as unknown })),
    verifyOtp: vi.fn(async (_input: unknown) => ({
      data: { user: confirmedUser, session: {} },
      error: null as unknown,
    })),
    exchangeCodeForSession: vi.fn(async (_code: string) => ({
      data: { user: confirmedUser, session: {} },
      error: null as unknown,
    })),
    getClaims: vi.fn(async () => ({
      data: { claims: { sub: confirmedUser.id } } as { claims: { sub: string } } | null,
      error: null as unknown,
    })),
  };

  return {
    auth,
    from: vi.fn((_table: string) => profileSelection),
    setProfileRole: (role: string | null) => {
      profileRole = role;
    },
    setProfileError: (error: unknown) => {
      profileError = error;
    },
    getQueriedProfileId: () => queriedProfileId,
  };
}

export type FakeSupabase = ReturnType<typeof fakeSupabase>;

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
