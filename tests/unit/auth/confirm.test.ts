import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, fakeSupabase, formData, RedirectSignal, type FakeSupabase } from '../support/fakeSupabase';

// Abuse protection is tested in tests/unit/abuse; here it always allows.
vi.mock('@/features/abuse/guard', () => ({ guardAction: async () => ({ status: 'allowed', permit: null }) }));


// Email confirmation: the link opens a page; the token is used only when the
// visitor presses "Confirm email" (the confirmEmail Server Action).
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

const { confirmEmail } = await import('@/features/auth/authService');
const { CONFIRM_LINK_TYPE, RECOVERY_LINK_TYPE, parseEmailLink, readTokenHash } = await import('@/features/auth/emailLinks');

const idle = { status: 'idle' } as const;
const TOKEN = 'pkce_0123456789abcdef0123456789abcdef';

let existingSession: FakeSupabase;
let verifier: FakeSupabase;

beforeEach(() => {
  existingSession = fakeSupabase();
  verifier = fakeSupabase();
  cookieClient.current = existingSession;
  isolatedClient.current = verifier;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('link parsing (allowed and rejected callback types)', () => {
  it('accepts only type=email on the confirmation page', () => {
    expect(parseEmailLink({ token_hash: TOKEN, type: 'email' }, CONFIRM_LINK_TYPE)).toBe(TOKEN);
    for (const type of ['signup', 'recovery', 'magiclink', 'invite', 'email_change', 'EMAIL', '', undefined]) {
      expect(parseEmailLink({ token_hash: TOKEN, type }, CONFIRM_LINK_TYPE)).toBeNull();
    }
  });

  it('accepts only type=recovery on the reset page', () => {
    expect(parseEmailLink({ token_hash: TOKEN, type: 'recovery' }, RECOVERY_LINK_TYPE)).toBe(TOKEN);
    for (const type of ['email', 'signup', 'magiclink', 'invite']) {
      expect(parseEmailLink({ token_hash: TOKEN, type }, RECOVERY_LINK_TYPE)).toBeNull();
    }
  });

  it('rejects missing, repeated, malformed or oversized tokens', () => {
    expect(parseEmailLink({ type: 'email' }, CONFIRM_LINK_TYPE)).toBeNull();
    expect(parseEmailLink({ token_hash: [TOKEN, TOKEN], type: 'email' }, CONFIRM_LINK_TYPE)).toBeNull();
    expect(parseEmailLink({ token_hash: 'abc', type: 'email' }, CONFIRM_LINK_TYPE)).toBeNull();
    expect(parseEmailLink({ token_hash: `${TOKEN}<script>`, type: 'email' }, CONFIRM_LINK_TYPE)).toBeNull();
    expect(parseEmailLink({ token_hash: 'a'.repeat(513), type: 'email' }, CONFIRM_LINK_TYPE)).toBeNull();
    expect(readTokenHash(formData({ token_hash: '../../etc' }))).toBeNull();
  });
});

describe('confirmEmail', () => {
  it('verifies the token as an email confirmation and sends the visitor to log in', async () => {
    await expect(confirmEmail(idle, formData({ token_hash: TOKEN }))).rejects.toThrow(new RedirectSignal('/auth/confirmed'));
    expect(verifier.auth.verifyOtp).toHaveBeenCalledWith({ type: 'email', token_hash: TOKEN });
  });

  it('does not sign the visitor in: only the new confirmation session is revoked', async () => {
    await expect(confirmEmail(idle, formData({ token_hash: TOKEN }))).rejects.toThrow(RedirectSignal);
    // "local" revokes just this session; the account's other sessions are untouched.
    expect(verifier.auth.signOut.mock.calls).toEqual([[{ scope: 'local' }]]);
  });

  it('still confirms when revoking the temporary session fails', async () => {
    verifier.auth.signOut.mockResolvedValueOnce({ error: authError('unexpected_failure', 500) });
    await expect(confirmEmail(idle, formData({ token_hash: TOKEN }))).rejects.toThrow(new RedirectSignal('/auth/confirmed'));
  });

  it('leaves an existing session in the browser untouched (no account switching)', async () => {
    await expect(confirmEmail(idle, formData({ token_hash: TOKEN }))).rejects.toThrow(RedirectSignal);
    expect(existingSession.auth.verifyOtp).not.toHaveBeenCalled();
    expect(existingSession.auth.signOut).not.toHaveBeenCalled();
  });

  it('ignores any redirect target posted with the form', async () => {
    const data = formData({ token_hash: TOKEN, next: 'https://evil.example', redirect_to: '//evil.example' });
    await expect(confirmEmail(idle, data)).rejects.toThrow(new RedirectSignal('/auth/confirmed'));
  });

  it('shows the link problem state for an expired or used token', async () => {
    verifier.auth.verifyOtp.mockResolvedValueOnce({ data: { user: null as never, session: null as never }, error: authError('otp_expired', 403) });
    expect(await confirmEmail(idle, formData({ token_hash: TOKEN }))).toEqual({ status: 'invalid_link' });
  });

  it('rejects a missing or malformed token without calling Supabase', async () => {
    expect(await confirmEmail(idle, formData({}))).toEqual({ status: 'invalid_link' });
    expect(await confirmEmail(idle, formData({ token_hash: 'x y' }))).toEqual({ status: 'invalid_link' });
    expect(verifier.auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('reports Auth server outages as a generic error without logging the token', async () => {
    const log = vi.spyOn(console, 'error');
    verifier.auth.verifyOtp.mockResolvedValueOnce({
      data: { user: null as never, session: null as never },
      error: authError('unexpected_failure', 500, `boom ${TOKEN}`),
    });
    expect(await confirmEmail(idle, formData({ token_hash: TOKEN }))).toEqual({ status: 'error' });
    expect(JSON.stringify(log.mock.calls)).not.toContain(TOKEN);
  });
});
