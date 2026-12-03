import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, formData, RedirectSignal, unconfirmedUser, type FakeSupabase } from '../support/fakeSupabase';

// The Server Actions run against the real Supabase provider with a fake
// Supabase client in place of the network. `client.current = null` simulates
// missing Supabase configuration.
const client: { current: FakeSupabase | null } = { current: null };

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => client.current,
}));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
}));

const { register, requestPasswordReset, resetPassword, signIn, signOut } = await import('@/features/auth/authService');
const { messages } = await import('@/features/auth/validation');

const idle = { status: 'idle' } as const;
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
const reset = (password = 'NewPassword1', confirmPassword = password) => formData({ password, confirmPassword });

let supabase: FakeSupabase;

beforeEach(() => {
  supabase = fakeSupabase();
  client.current = supabase;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('missing Supabase configuration', () => {
  beforeEach(() => {
    client.current = null;
  });

  it('reports "unavailable" for every valid submission and never fakes success', async () => {
    expect(await signIn(idle, login())).toEqual({ status: 'unavailable' });
    expect(await register(idle, registration())).toEqual({ status: 'unavailable' });
    expect(await requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'unavailable' });
    expect(await resetPassword(idle, reset())).toEqual({ status: 'unavailable' });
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

  it('reports unexpected failures (for example rate limits) as a generic error', async () => {
    supabase.auth.signInWithPassword.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: authError('over_request_rate_limit', 429),
    });
    expect(await signIn(idle, login())).toEqual({ status: 'error' });
  });
});

describe('register', () => {
  it('rejects invalid input without calling Supabase', async () => {
    const result = await register(idle, registration({ email: 'alex@email', confirmPassword: 'Nope1234' }));
    expect(result).toEqual({ status: 'invalid', errors: { email: messages.emailInvalid, confirmPassword: messages.passwordMismatch } });
    expect(supabase.auth.signUp).not.toHaveBeenCalled();
  });

  it('asks the user to confirm their email when Supabase requires confirmation', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    expect(await register(idle, registration())).toEqual({ status: 'confirmation_required' });
    expect(supabase.auth.signUp).toHaveBeenCalledWith({
      email: 'alex@example.com',
      password: 'CorrectHorse1',
      options: {
        data: { first_name: 'Alex', last_name: 'Taylor' },
        emailRedirectTo: 'http://localhost:3000/auth/confirm?next=%2Fclient',
      },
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

  it('omits the redirect when no site URL is configured, so Supabase uses its dashboard Site URL', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', '');
    await register(idle, registration());
    expect(supabase.auth.signUp.mock.calls[0][0]).toMatchObject({ options: { emailRedirectTo: undefined } });
  });
});

describe('requestPasswordReset', () => {
  it('rejects an invalid email without calling Supabase', async () => {
    expect(await requestPasswordReset(idle, formData({ email: 'nope' }))).toEqual({ status: 'invalid', errors: { email: messages.emailInvalid } });
    expect(supabase.auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });

  it('sends a reset link that returns to /reset-password', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://dev.example.com/');
    expect(await requestPasswordReset(idle, formData({ email: ' client@example.com ' }))).toEqual({ status: 'success' });
    expect(supabase.auth.resetPasswordForEmail).toHaveBeenCalledWith('client@example.com', {
      redirectTo: 'https://dev.example.com/auth/confirm?next=%2Freset-password',
    });
  });

  it('reports a failed request (for example the email rate limit) as an error', async () => {
    supabase.auth.resetPasswordForEmail.mockResolvedValueOnce({ data: {}, error: authError('over_email_send_rate_limit', 429) });
    expect(await requestPasswordReset(idle, formData({ email: 'client@example.com' }))).toEqual({ status: 'error' });
  });
});

describe('resetPassword', () => {
  it('validates the new password', async () => {
    expect(await resetPassword(idle, reset('short'))).toEqual({ status: 'invalid', errors: { password: messages.passwordTooShort } });
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it('reports an expired or missing recovery session as "expired"', async () => {
    supabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    expect(await resetPassword(idle, reset())).toEqual({ status: 'expired' });
    expect(supabase.auth.updateUser).not.toHaveBeenCalled();
  });

  it('updates the password and signs out every session', async () => {
    expect(await resetPassword(idle, reset())).toEqual({ status: 'success' });
    expect(supabase.auth.updateUser).toHaveBeenCalledWith({ password: 'NewPassword1' });
    expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('rejects reusing the current password', async () => {
    supabase.auth.updateUser.mockResolvedValueOnce({ data: { user: unconfirmedUser as never }, error: authError('same_password', 422) });
    expect(await resetPassword(idle, reset())).toEqual({ status: 'invalid', errors: { password: messages.passwordSame } });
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
