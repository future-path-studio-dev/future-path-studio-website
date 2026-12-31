import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, formData, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

// Abuse protection is tested in tests/unit/abuse; here it always allows.
vi.mock('@/features/abuse/guard', () => ({ guardAction: async () => ({ status: 'allowed', permit: null }) }));


// The Server Actions run against the real Supabase provider with fake Supabase
// clients in place of the network. `cookieClient` is the per-request client
// bound to the browser's cookies; `isolatedClient` is the cookie-less client
// used for email links. `cookieClient.current = null` simulates missing config.
const cookieClient: { current: FakeSupabase | null } = { current: null };
const isolatedClient: { current: FakeSupabase | null } = { current: null };

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => cookieClient.current,
  createIsolatedSupabaseClient: () => isolatedClient.current,
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

const { confirmEmail, register, requestPasswordReset, resetPassword, signIn, signOut } = await import('@/features/auth/authService');
const { messages } = await import('@/features/auth/validation');

const idle = { status: 'idle' } as const;
const TOKEN = 'pkce_0123456789abcdef0123456789abcdef';
const login = (email = 'client@example.com', password = 'CorrectHorse1') => formData({ email, password });
const registration = (overrides: Record<string, string> = {}) =>
  formData({
    firstName: ' Alex ',
    lastName: 'Taylor',
    email: 'alex@example.com',
    password: 'CorrectHorse1',
    confirmPassword: 'CorrectHorse1',
    terms: 'on',
    ...overrides,
  });

let supabase: FakeSupabase;

beforeEach(() => {
  supabase = fakeSupabase();
  cookieClient.current = supabase;
  isolatedClient.current = fakeSupabase();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('missing Supabase configuration', () => {
  beforeEach(() => {
    cookieClient.current = null;
    isolatedClient.current = null;
  });

  it('reports "unavailable" for every valid submission and never fakes success', async () => {
    expect(await signIn(idle, login())).toEqual({ status: 'unavailable' });
    expect(await register(idle, registration())).toEqual({ status: 'unavailable' });
    expect(await requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'unavailable' });
    expect(await confirmEmail(idle, formData({ token_hash: TOKEN }))).toEqual({ status: 'unavailable' });
    expect(await resetPassword(idle, formData({ token_hash: TOKEN, password: 'NewPassword1', confirmPassword: 'NewPassword1' }))).toEqual({
      status: 'unavailable',
    });
    expect(await signOut()).toEqual({ status: 'unavailable' });
  });

  it('still reports validation errors first', async () => {
    expect(await signIn(idle, login('', ''))).toMatchObject({ status: 'invalid' });
  });
});

describe('signIn', () => {
  it('rejects invalid input on the server without calling Supabase', async () => {
    const result = await signIn(idle, login('alex.taylor@email', ''));
    expect(result).toEqual({ status: 'invalid', errors: { email: messages.emailInvalid, password: messages.passwordRequired } });
    expect(supabase.auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it('signs in with a trimmed email', async () => {
    expect(await signIn(idle, login('  client@example.com  '))).toEqual({ status: 'success' });
    expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: 'client@example.com', password: 'CorrectHorse1' });
  });

  it('maps invalid credentials to "rejected"', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: authError('invalid_credentials', 400, 'Invalid login credentials'),
    });
    expect(await signIn(idle, login())).toEqual({ status: 'rejected' });
  });

  it('recognises invalid credentials from older Auth servers without an error code', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: Object.assign(new Error('Invalid login credentials'), { status: 400 }),
    });
    expect(await signIn(idle, login())).toEqual({ status: 'rejected' });
  });

  it('reports an account awaiting email confirmation as "unconfirmed"', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: authError('email_not_confirmed'),
    });
    expect(await signIn(idle, login())).toEqual({ status: 'unconfirmed' });
  });

  it('never keeps a session for an unconfirmed account, even if Supabase returns one', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: unconfirmedUser, session: {} }, error: null });
    expect(await signIn(idle, login())).toEqual({ status: 'unconfirmed' });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('reports Supabase\'s rate limit as "rate_limited" and a rejected CAPTCHA as "captcha_failed"', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: authError('over_request_rate_limit', 429),
    });
    expect(await signIn(idle, login())).toEqual({ status: 'rate_limited' });
    supabase.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: null, session: null }, error: authError('captcha_failed', 400) });
    expect(await signIn(idle, login())).toEqual({ status: 'captcha_failed' });
  });

  it('reports other unexpected failures as a generic error', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({ data: { user: null, session: null }, error: authError('unexpected_failure', 500) });
    expect(await signIn(idle, login())).toEqual({ status: 'error' });
  });
});

describe('register', () => {
  it('rejects invalid input without calling Supabase', async () => {
    const result = await register(idle, registration({ email: 'alex@email', confirmPassword: 'Nope1234' }));
    expect(result).toEqual({ status: 'invalid', errors: { email: messages.emailInvalid, confirmPassword: messages.passwordMismatch } });
    expect(supabase.auth.signUp).not.toHaveBeenCalled();
  });

  it('asks the user to confirm their email and sends no redirect URL (links come from the Site URL)', async () => {
    expect(await register(idle, registration())).toEqual({ status: 'confirmation_required' });
    expect(supabase.auth.signUp).toHaveBeenCalledWith({
      email: 'alex@example.com',
      password: 'CorrectHorse1',
      options: { data: { first_name: 'Alex', last_name: 'Taylor' } },
    });
  });

  it('does not reveal an already-registered email (Supabase returns an obfuscated user)', async () => {
    supabase.auth.signUp.mockResolvedValueOnce({ data: { user: { ...unconfirmedUser, identities: [] }, session: null }, error: null });
    expect(await register(idle, registration())).toEqual({ status: 'confirmation_required' });
  });

  it('does not sign the user in when confirmation is disabled in the dashboard', async () => {
    supabase.auth.signUp.mockResolvedValueOnce({ data: { user: { ...unconfirmedUser, identities: [{}] }, session: {} }, error: null });
    expect(await register(idle, registration())).toEqual({ status: 'success' });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('maps an existing account error to "rejected"', async () => {
    supabase.auth.signUp.mockResolvedValueOnce({ data: { user: { ...unconfirmedUser, identities: [] }, session: null }, error: authError('user_already_exists', 422) });
    expect(await register(idle, registration())).toEqual({ status: 'rejected' });
  });

  it('maps a weak password to a password field error', async () => {
    supabase.auth.signUp.mockResolvedValueOnce({ data: { user: { ...unconfirmedUser, identities: [] }, session: null }, error: authError('weak_password', 422) });
    expect(await register(idle, registration())).toEqual({ status: 'invalid', errors: { password: messages.passwordWeak } });
  });
});

describe('requestPasswordReset', () => {
  it('rejects an invalid email without calling Supabase', async () => {
    expect(await requestPasswordReset(idle, formData({ email: 'nope' }))).toEqual({ status: 'invalid', errors: { email: messages.emailInvalid } });
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('requests a reset link without a redirect URL (the email template uses the Site URL)', async () => {
    expect(await requestPasswordReset(idle, formData({ email: ' client@example.com ' }))).toEqual({ status: 'success' });
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith('client@example.com');
  });

  it('reports Supabase\'s email rate limit as "rate_limited" (S2), not as a generic error', async () => {
    supabase.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: {}, error: authError('over_email_send_rate_limit', 429) });
    expect(await requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'rate_limited' });
  });

  it('reports any other failed request as an error', async () => {
    supabase.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: {}, error: authError('unexpected_failure', 500) });
    expect(await requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'error' });
  });
});

describe('signOut', () => {
  it('clears the session and redirects to /login', async () => {
    await expect(signOut()).rejects.toThrow(new RedirectSignal('/login'));
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('reports a failed logout instead of redirecting', async () => {
    supabase.auth.signOut.mockResolvedValueOnce({ error: authError('unexpected_failure', 500) });
    expect(await signOut()).toEqual({ status: 'error' });
  });
});
