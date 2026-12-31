import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AbuseConfig } from '@/features/abuse/config';
import { authError, fakeSupabase, formData, type FakeSupabase } from '../support/fakeSupabase';

// The real Server Actions, guard and Supabase provider together, with only the
// limiter, the Turnstile verifier and the Supabase client faked.
const verify = vi.fn(async () => ({ status: 'passed' }) as const);
const consume = vi.fn(async () => ({ status: 'allowed' }) as const);
const config: AbuseConfig = {
  mode: 'enforcing',
  limiter: { consume },
  captcha: { verify },
  keySecret: 'k'.repeat(32),
  gate: null,
  onVercel: false,
  testKeys: false,
};
vi.mock('@/features/abuse/config', () => ({ getAbuseConfig: () => config }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));

let supabase: FakeSupabase;
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => supabase,
  createIsolatedSupabaseClient: () => fakeSupabase(),
}));

const { signIn, register, requestPasswordReset } = await import('@/features/auth/authService');

const idle = { status: 'idle' } as const;
const actions = [
  {
    name: 'login',
    run: (token: Record<string, string>) => signIn(idle, formData({ email: 'a@example.com', password: 'CorrectHorse1', ...token })),
    call: () => supabase.auth.signInWithPassword,
    sentToken: () => (supabase.auth.signInWithPassword.mock.calls[0]?.[0] as { options?: { captchaToken?: string } }).options?.captchaToken,
  },
  {
    name: 'registration',
    run: (token: Record<string, string>) =>
      register(idle, formData({ firstName: 'A', lastName: 'B', email: 'a@example.com', password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1', terms: 'on', ...token })),
    call: () => supabase.auth.signUp,
    sentToken: () => (supabase.auth.signUp.mock.calls[0]?.[0] as { options?: { captchaToken?: string } }).options?.captchaToken,
  },
  {
    name: 'password reset request',
    run: (token: Record<string, string>) => requestPasswordReset(idle, formData({ email: 'a@example.com', ...token })),
    call: () => supabase.auth.resetPasswordForEmail,
    sentToken: () => (supabase.auth.resetPasswordForEmail.mock.calls[0]?.[1] as { captchaToken?: string } | undefined)?.captchaToken,
  },
];
const posted = (token: string) => ({ 'cf-turnstile-response': token });

beforeEach(() => {
  supabase = fakeSupabase();
  verify.mockClear();
});

describe.each(actions)('$name with CAPTCHA enforced', ({ run, call, sentToken }) => {
  it('refuses a missing, empty, malformed or oversized token without calling Supabase', async () => {
    for (const token of [{}, posted(''), posted('not a token'), posted('x'.repeat(2049))]) {
      expect(await run(token)).toEqual({ status: 'captcha_failed' });
    }
    expect(call()).not.toHaveBeenCalled();
  });

  it('forwards the token to Supabase exactly once and never verifies it itself', async () => {
    await run(posted('tok-1'));
    expect(call()).toHaveBeenCalledTimes(1);
    expect(sentToken()).toBe('tok-1');
    expect(verify).not.toHaveBeenCalled();
  });

  it('reports a token Supabase rejects, without retrying', async () => {
    const rejected = { data: { user: null, session: null }, error: authError('captcha_failed', 400) };
    call().mockResolvedValue(rejected as never);
    expect(await run(posted('well-formed-but-unsolved'))).toEqual({ status: 'captcha_failed' });
    expect(call()).toHaveBeenCalledTimes(1);
  });
});
