import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

// Opening an emailed link renders these gates. They must never create a
// Supabase client (and so can never use up a one-time token).
const factories = { server: 0, isolated: 0 };

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => {
    factories.server++;
    return null;
  },
  createIsolatedSupabaseClient: () => {
    factories.isolated++;
    return null;
  },
}));

const { ConfirmEmailGate, ResetPasswordGate } = await import('@/components/auth/EmailLinkGates');
const { default: ConfirmEmailForm } = await import('@/components/auth/ConfirmEmailForm');
const { default: ResetPasswordForm } = await import('@/components/auth/ResetPasswordForm');
const { default: AuthLinkProblem } = await import('@/components/auth/AuthLinkProblem');

const TOKEN = 'pkce_0123456789abcdef0123456789abcdef';
const open = async (gate: typeof ConfirmEmailGate, params: Record<string, string>) =>
  (await gate({ searchParams: Promise.resolve(params) })) as ReactElement<{ tokenHash?: string; kind?: string }>;

beforeEach(() => {
  factories.server = 0;
  factories.isolated = 0;
});

describe('opening an email link does not verify it', () => {
  it('confirmation link renders the confirm button without calling Supabase', async () => {
    const element = await open(ConfirmEmailGate, { token_hash: TOKEN, type: 'email' });
    expect(element.type).toBe(ConfirmEmailForm);
    expect(element.props.tokenHash).toBe(TOKEN);
    expect(factories).toEqual({ server: 0, isolated: 0 });
  });

  it('recovery link renders the reset form without calling Supabase', async () => {
    const element = await open(ResetPasswordGate, { token_hash: TOKEN, type: 'recovery' });
    expect(element.type).toBe(ResetPasswordForm);
    expect(element.props.tokenHash).toBe(TOKEN);
    expect(factories).toEqual({ server: 0, isolated: 0 });
  });

  it('wrong, unsupported or malformed links render the problem state and never a form', async () => {
    const cases: [typeof ConfirmEmailGate, Record<string, string>, string][] = [
      [ConfirmEmailGate, { token_hash: TOKEN, type: 'recovery' }, 'confirm'],
      [ConfirmEmailGate, { token_hash: TOKEN, type: 'signup' }, 'confirm'],
      [ConfirmEmailGate, { token_hash: 'short', type: 'email' }, 'confirm'],
      [ResetPasswordGate, { token_hash: TOKEN, type: 'email' }, 'reset'],
      [ResetPasswordGate, { token_hash: TOKEN, type: 'magiclink' }, 'reset'],
      [ResetPasswordGate, {}, 'reset'],
    ];
    for (const [gate, params, kind] of cases) {
      const element = await open(gate, params);
      expect(element.type).toBe(AuthLinkProblem);
      expect(element.props.kind).toBe(kind);
    }
    expect(factories).toEqual({ server: 0, isolated: 0 });
  });
});
