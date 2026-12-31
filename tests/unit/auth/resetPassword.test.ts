import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, formData, RedirectSignal, type FakeSupabase } from '../support/fakeSupabase';

// Abuse protection is tested in tests/unit/abuse; here it always allows.
vi.mock('@/features/abuse/guard', () => ({ guardAction: async () => ({ status: 'allowed', permit: null }) }));


// Password reset from an emailed recovery link. The recovery token is verified
// in the same Server Action that sets the password, using a cookie-less client.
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

const { resetPassword } = await import('@/features/auth/authService');
const { messages } = await import('@/features/auth/validation');

const idle = { status: 'idle' } as const;
const TOKEN = 'pkce_0123456789abcdef0123456789abcdef';
const submit = (fields: Record<string, string>) => resetPassword(idle, formData(fields));
const valid = { token_hash: TOKEN, password: 'NewPassword1', confirmPassword: 'NewPassword1' };

let signedIn: FakeSupabase;
let recovery: FakeSupabase;

beforeEach(() => {
  // The browser already has an ordinary signed-in session.
  signedIn = fakeSupabase();
  recovery = fakeSupabase();
  cookieClient.current = signedIn;
  isolatedClient.current = recovery;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('ordinary signed-in sessions cannot change the password', () => {
  it('refuses a submission without a recovery token, even when signed in', async () => {
    expect(await submit({ password: valid.password, confirmPassword: valid.confirmPassword })).toEqual({ status: 'expired' });
    expect(signedIn.auth.updateUser).not.toHaveBeenCalled();
    expect(recovery.auth.updateUser).not.toHaveBeenCalled();
  });

  it('refuses a malformed token without calling Supabase', async () => {
    expect(await submit({ ...valid, token_hash: 'not a token!' })).toEqual({ status: 'expired' });
    expect(recovery.auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('refuses an invalid, expired or used token and never updates the signed-in account', async () => {
    recovery.auth.verifyOtp.mockResolvedValueOnce({ data: { user: null as never, session: null as never }, error: authError('otp_expired', 403) });
    expect(await submit(valid)).toEqual({ status: 'expired' });
    expect(recovery.auth.updateUser).not.toHaveBeenCalled();
    expect(signedIn.auth.updateUser).not.toHaveBeenCalled();
  });

  it('never uses the cookie-bound session to change the password', async () => {
    await submit(valid);
    expect(signedIn.auth.updateUser).not.toHaveBeenCalled();
    expect(signedIn.auth.getUser).not.toHaveBeenCalled();
  });
});

describe('verified recovery', () => {
  it('verifies the recovery token, sets the password and revokes every session', async () => {
    expect(await submit(valid)).toEqual({ status: 'success' });
    expect(recovery.auth.verifyOtp).toHaveBeenCalledWith({ type: 'recovery', token_hash: TOKEN });
    expect(recovery.auth.updateUser).toHaveBeenCalledWith({ password: 'NewPassword1' });
    expect(recovery.auth.signOut).toHaveBeenCalledWith({ scope: 'global' });
    // Verification order: the token is checked before the password changes.
    expect(recovery.auth.verifyOtp.mock.invocationCallOrder[0]).toBeLessThan(recovery.auth.updateUser.mock.invocationCallOrder[0]);
  });

  it('a successful global sign-out needs no extra local revocation', async () => {
    await submit(valid);
    expect(recovery.auth.signOut).toHaveBeenCalledTimes(1);
  });

  it('retries a failed global sign-out once', async () => {
    recovery.auth.signOut.mockResolvedValueOnce({ error: authError('unexpected_failure', 500) });
    expect(await submit(valid)).toEqual({ status: 'success' });
    expect(recovery.auth.signOut.mock.calls).toEqual([[{ scope: 'global' }], [{ scope: 'global' }]]);
  });

  it('tells the user when other sessions could not be revoked, and still revokes the recovery session', async () => {
    recovery.auth.signOut
      .mockResolvedValueOnce({ error: authError('unexpected_failure', 500) })
      .mockResolvedValueOnce({ error: authError('unexpected_failure', 502) });
    expect(await submit(valid)).toEqual({ status: 'success_sessions_active' });
    expect(recovery.auth.signOut.mock.calls).toEqual([[{ scope: 'global' }], [{ scope: 'global' }], [{ scope: 'local' }]]);
  });

  it('revokes the recovery session when updateUser throws', async () => {
    recovery.auth.updateUser.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await submit(valid)).toEqual({ status: 'error' });
    expect(recovery.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('validates the new password before using the one-time token', async () => {
    expect(await submit({ ...valid, password: 'short', confirmPassword: 'short' })).toEqual({
      status: 'invalid',
      errors: { password: messages.passwordTooShort },
    });
    expect(recovery.auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('reports a rejected password and revokes the recovery session', async () => {
    recovery.auth.updateUser.mockResolvedValueOnce({ data: { user: null as never }, error: authError('weak_password', 422) });
    expect(await submit(valid)).toEqual({ status: 'password_rejected' });
    expect(recovery.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('treats reauthentication_needed as a refusal and requires a new link', async () => {
    recovery.auth.updateUser.mockResolvedValueOnce({ data: { user: null as never }, error: authError('reauthentication_needed', 400) });
    expect(await submit(valid)).toEqual({ status: 'expired' });
    expect(recovery.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(recovery.auth.signOut).not.toHaveBeenCalledWith({ scope: 'global' });
  });

  it('reports Auth server failures as a generic error and still revokes the recovery session', async () => {
    recovery.auth.updateUser.mockResolvedValueOnce({ data: { user: null as never }, error: authError('unexpected_failure', 500) });
    expect(await submit(valid)).toEqual({ status: 'error' });
    expect(recovery.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('does not log the token', async () => {
    const log = vi.spyOn(console, 'error');
    recovery.auth.updateUser.mockResolvedValueOnce({ data: { user: null as never }, error: authError('unexpected_failure', 500, `failed for ${TOKEN}`) });
    await submit(valid);
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});
