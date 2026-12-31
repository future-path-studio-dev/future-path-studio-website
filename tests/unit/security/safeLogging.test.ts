import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, formData, type FakeSupabase } from '../support/fakeSupabase';

// Abuse protection is tested in tests/unit/abuse; here it always allows.
vi.mock('@/features/abuse/guard', () => ({
  guardAction: async (action: string) => ({
    status: 'allowed',
    permit:
      action === 'contact'
        ? (await import('@/features/submissions/permit')).createSubmissionPermit({ keyId: 'k1', key: Buffer.alloc(32) }, 'contact')
        : null,
  }),
}));


// Every Server Action, the session check and the proxy log failures without
// messages, emails, URLs or tokens (lib/errorSummary.ts).

const cookieClient: { current: FakeSupabase | null } = { current: null };
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => cookieClient.current,
  createIsolatedSupabaseClient: () => cookieClient.current,
}));
vi.mock('next/server', async (original) => ({ ...(await original<object>()), connection: async () => {} }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('redirect'); } }));
const enquiryStore = vi.hoisted(() => ({ save: async (record: unknown): Promise<void> => void record }));
vi.mock('@/features/enquiries/store', () => ({ getEnquiryStore: () => enquiryStore }));
const ssr = vi.hoisted(() => ({ getClaims: async (): Promise<unknown> => ({ data: null, error: null }) }));
vi.mock('@supabase/ssr', () => ({ createServerClient: () => ({ auth: { getClaims: () => ssr.getClaims() } }) }));

const auth = await import('@/features/auth/authService');
const { getCurrentUser } = await import('@/features/auth/session');
const { updateSession } = await import('@/lib/supabase/proxy');
const { submitEnquiry } = await import('@/features/enquiries/submitEnquiry');

const SECRET = 'client@example.com at https://abc.supabase.co token=eyJhbGciOiJIUzI1NiJ9.secret';
const leaky = () => Object.assign(authError('unexpected_failure', 500, SECRET), { cause: new Error(SECRET) });
const idle = { status: 'idle' } as const;

let supabase: FakeSupabase;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  supabase = fakeSupabase();
  cookieClient.current = supabase;
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
});

function expectSafeLog(label: string) {
  expect(consoleError).toHaveBeenCalledWith(label, 'AuthApiError code=unexpected_failure status=500');
  const logged = JSON.stringify(consoleError.mock.calls) + consoleError.mock.calls.flat().map(String).join(' ');
  expect(logged).not.toMatch(/example\.com|supabase\.co|eyJ|secret/);
}

describe('safe error logging', () => {
  it('signIn', async () => {
    supabase.auth.signInWithPassword.mockRejectedValueOnce(leaky());
    expect(await auth.signIn(idle, formData({ email: 'client@example.com', password: 'CorrectHorse1' }))).toEqual({ status: 'error' });
    expectSafeLog('Sign-in failed');
  });

  it('register', async () => {
    supabase.auth.signUp.mockRejectedValueOnce(leaky());
    const result = await auth.register(idle, formData({
      firstName: 'Alex', lastName: 'Taylor', email: 'alex@example.com', password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1', terms: 'on',
    }));
    expect(result).toEqual({ status: 'error' });
    expectSafeLog('Registration failed');
  });

  it('requestPasswordReset', async () => {
    supabase.auth.resetPasswordForEmail.mockRejectedValueOnce(leaky());
    expect(await auth.requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'error' });
    expectSafeLog('Password reset request failed');
  });

  it('confirmEmail and resetPassword (verification throws)', async () => {
    supabase.auth.verifyOtp.mockRejectedValue(leaky());
    const token = 'pkce_0123456789abcdef0123456789abcdef';
    expect(await auth.confirmEmail(idle, formData({ token_hash: token }))).toEqual({ status: 'error' });
    expectSafeLog('Email confirmation failed');
    expect(await auth.resetPassword(idle, formData({ token_hash: token, password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1' }))).toEqual({ status: 'error' });
    expectSafeLog('Password reset failed');
  });

  it('signOut', async () => {
    supabase.auth.signOut.mockRejectedValueOnce(leaky());
    expect(await auth.signOut()).toEqual({ status: 'error' });
    expectSafeLog('Sign-out failed');
  });

  it('session verification', async () => {
    supabase.auth.getUser.mockRejectedValueOnce(leaky());
    expect(await getCurrentUser()).toBeNull();
    expectSafeLog('Session verification failed');
  });

  it('proxy session refresh', async () => {
    ssr.getClaims = async () => { throw leaky(); };
    await updateSession(new NextRequest('http://localhost:3000/client'));
    expectSafeLog('Session refresh failed');
  });

  it('contact enquiry save', async () => {
    enquiryStore.save = async () => { throw leaky(); };
    const result = await submitEnquiry({ status: 'idle' } as never, formData({
      firstName: 'Alex', lastName: 'Taylor', email: 'alex@example.com', subject: 'Hello', message: 'A message long enough to pass.',
    }));
    expect(result.status).toBe('error');
    expectSafeLog('Failed to save contact enquiry');
  });
});
