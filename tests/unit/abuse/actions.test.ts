import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, formData, type FakeSupabase } from '../support/fakeSupabase';
import type { GuardResult } from '@/features/abuse/types';

// The Server Actions with the guard replaced by a controllable fake: a refusal
// must mean Supabase (or the enquiry store) is never called.
const guard = vi.fn<(action: string, input: Record<string, unknown>) => Promise<GuardResult>>();
vi.mock('@/features/abuse/guard', () => ({ guardAction: (action: string, input: Record<string, unknown>) => guard(action, input) }));

let supabase: FakeSupabase;
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => supabase,
  createIsolatedSupabaseClient: () => fakeSupabase(),
}));
vi.mock('next/navigation', () => ({ redirect: () => undefined }));

const save = vi.fn(async (...call: [record: unknown, permit: unknown]) => void call);
vi.mock('@/features/enquiries/store', () => ({ getEnquiryStore: () => ({ save }) }));

const { signIn, register, requestPasswordReset, resetPassword, confirmEmail } = await import('@/features/auth/authService');
const { submitEnquiry } = await import('@/features/enquiries/submitEnquiry');

const idle = { status: 'idle' } as const;
const TOKEN = 'pkce_0123456789abcdef0123456789abcdef';
const { createSubmissionPermit } = await import('@/features/submissions/permit');
const allowed = (captchaToken?: string): GuardResult => ({ status: 'allowed', captchaToken, permit: null });
const allowedWithPermit = (): GuardResult => ({
  status: 'allowed',
  permit: createSubmissionPermit({ keyId: 'k1', key: Buffer.alloc(32) }, 'contact'),
});
const contact = (extra: Record<string, string> = {}) =>
  formData({ firstName: 'Ana', lastName: 'Lee', email: 'ana@example.com', subject: 'Hello', message: 'A question', ...extra });

beforeEach(() => {
  supabase = fakeSupabase();
  guard.mockReset();
  save.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('auth actions', () => {
  it('passes the trimmed email and the posted CAPTCHA token to the guard, then the token to Supabase', async () => {
    guard.mockResolvedValue(allowed('tok-1'));
    expect(await signIn(idle, formData({ email: ' a@example.com ', password: 'CorrectHorse1', 'cf-turnstile-response': 'tok-1' }))).toEqual({ status: 'success' });
    expect(guard).toHaveBeenCalledWith('sign_in', { email: 'a@example.com', captchaToken: 'tok-1' });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'a@example.com', password: 'CorrectHorse1', options: { captchaToken: 'tok-1' } });
  });

  it('never calls Supabase when the guard refuses, and reports each refusal distinctly', async () => {
    const login = formData({ email: 'a@example.com', password: 'CorrectHorse1' });
    guard.mockResolvedValue({ status: 'rate_limited', retryAfterSeconds: 60 });
    expect(await signIn(idle, login)).toEqual({ status: 'rate_limited' });
    guard.mockResolvedValue({ status: 'captcha_failed' });
    expect(await signIn(idle, login)).toEqual({ status: 'captcha_failed' });
    guard.mockResolvedValue({ status: 'unavailable' });
    expect(await signIn(idle, login)).toEqual({ status: 'error' });
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('guards registration, reset requests, password resets and email confirmation the same way', async () => {
    guard.mockResolvedValue({ status: 'rate_limited', retryAfterSeconds: 60 });
    const reg = formData({ firstName: 'A', lastName: 'B', email: 'a@example.com', password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1', terms: 'on' });
    expect(await register(idle, reg)).toEqual({ status: 'rate_limited' });
    expect(await requestPasswordReset(idle, formData({ email: 'a@example.com' }))).toEqual({ status: 'rate_limited' });
    expect(await resetPassword(idle, formData({ token_hash: TOKEN, password: 'NewPassword1', confirmPassword: 'NewPassword1' }))).toEqual({ status: 'rate_limited' });
    expect(await confirmEmail(idle, formData({ token_hash: TOKEN }))).toEqual({ status: 'rate_limited' });
    expect(supabase.auth.signUp).not.toHaveBeenCalled();
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
    expect(guard.mock.calls.map(([action]) => action)).toEqual(['register', 'password_reset_request', 'password_reset', 'email_confirm']);
  });

  it('forwards the CAPTCHA token on registration and reset requests', async () => {
    guard.mockResolvedValue(allowed('tok-2'));
    await register(idle, formData({ firstName: 'A', lastName: 'B', email: 'a@example.com', password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1', terms: 'on' }));
    expect(supabase.auth.signUp).toHaveBeenCalledWith(expect.objectContaining({ options: expect.objectContaining({ captchaToken: 'tok-2' }) }));
    await requestPasswordReset(idle, formData({ email: 'a@example.com' }));
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith('a@example.com', { captchaToken: 'tok-2' });
  });

  it('does not run the guard for invalid input (no provider calls, no counted attempt)', async () => {
    expect((await signIn(idle, formData({ email: 'nope', password: '' }))).status).toBe('invalid');
    expect(guard).not.toHaveBeenCalled();
  });
});

describe('contact enquiry action', () => {
  it('saves only after the guard allows it, handing the store the permit', async () => {
    const result = allowedWithPermit();
    guard.mockResolvedValue(result);
    expect(await submitEnquiry(idle, contact({ 'cf-turnstile-response': 'tok' }))).toEqual({ status: 'success' });
    expect(guard).toHaveBeenCalledWith('contact', { captchaToken: 'tok' });
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ source: 'contact-page', message: 'A question' }), result.status === 'allowed' ? result.permit : null);
  });

  it('does not write when "allowed" arrives without a permit (fails closed)', async () => {
    guard.mockResolvedValue(allowed());
    expect((await submitEnquiry(idle, contact())).status).toBe('protection_unavailable');
    expect(save).not.toHaveBeenCalled();
  });

  it('never writes when refused, keeps the visitor\'s input, and tells them why', async () => {
    for (const [result, status] of [
      [{ status: 'rate_limited', retryAfterSeconds: 9 }, 'rate_limited'],
      [{ status: 'captcha_failed' }, 'captcha_failed'],
      [{ status: 'unavailable' }, 'protection_unavailable'],
    ] as const) {
      guard.mockResolvedValue(result);
      const outcome = await submitEnquiry(idle, contact());
      expect(outcome.status).toBe(status);
      expect('values' in outcome && outcome.values.message).toBe('A question');
    }
    expect(save).not.toHaveBeenCalled();
  });
});
