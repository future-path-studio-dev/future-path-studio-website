import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const { createSubmissionPermit } = await import('@/features/submissions/permit');
const { payloadDigest } = await import('@/features/submissions/gateToken');
const { submitContactEnquiry, submitConsultationRequest, submitResourceEnquiry, SubmissionWriteError } = await import(
  '@/features/submissions/gatedWrites'
);

const KEY = Buffer.from('cd'.repeat(32), 'hex');
const USER = '00000000-0000-4000-8000-0000000000AA';

function client(sub: string | null, rpcError: { code?: string } | null = null, claimsError = false) {
  const rpc = vi.fn(async (...call: [fn: string, args: Record<string, unknown>]) => ({ data: call && null, error: rpcError }));
  const getClaims = vi.fn(async () =>
    claimsError ? { data: null, error: new Error('jwt') } : { data: sub ? { claims: { sub } } : null, error: null },
  );
  return { supabase: { rpc, auth: { getClaims } } as unknown as SupabaseClient, rpc, getClaims };
}

// Recomputes the MAC the database expects for the RPC arguments it received.
function expectedMac(token: string, subject: string, payload: (string | null)[]) {
  const [, kid, action, exp, nonce] = token.split('.');
  return createHmac('sha256', KEY).update(['v2', kid, action, exp, nonce, subject, payloadDigest(payload)].join('|')).digest('hex');
}

const contact = { firstName: 'Ana', lastName: 'Lee', email: 'ana@example.test', subject: 'Hi', message: 'Hello' };

describe('gated public writes', () => {
  it('contact: one RPC call, token bound to anon and to exactly the values sent', async () => {
    const { supabase, rpc } = client(null);
    await submitContactEnquiry(supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'contact'), contact);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe('submit_contact_enquiry');
    expect(args).toMatchObject({ p_first_name: 'Ana', p_last_name: 'Lee', p_email: 'ana@example.test', p_subject: 'Hi', p_message: 'Hello' });
    const token = String(args.p_gate);
    expect(token.split('.')[5]).toBe(expectedMac(token, 'anon', ['Ana', 'Lee', 'ana@example.test', 'Hi', 'Hello']));
  });

  it('contact: a signed-in visitor\'s token is bound to their lower-case user id from the verified session', async () => {
    const { supabase, rpc } = client(USER);
    await submitContactEnquiry(supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'contact'), contact);
    const token = String(rpc.mock.calls[0][1].p_gate);
    expect(token.split('.')[5]).toBe(expectedMac(token, USER.toLowerCase(), ['Ana', 'Lee', 'ana@example.test', 'Hi', 'Hello']));
  });

  it('booking: NULL phone and message stay NULL and are bound as NULL; service id lower-cased', async () => {
    const { supabase, rpc } = client(null);
    await submitConsultationRequest(supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'booking'), {
      serviceId: '00000000-0000-4000-8000-0000000000C1', firstName: 'Bo', lastName: 'Ng', email: 'bo@example.test',
      phone: null, preferredDate: '2027-01-15', message: null,
    });
    const [fn, args] = rpc.mock.calls[0];
    expect(fn).toBe('submit_consultation_request');
    expect(args).toMatchObject({ p_service_id: '00000000-0000-4000-8000-0000000000c1', p_phone: null, p_message: null, p_preferred_date: '2027-01-15' });
    const token = String(args.p_gate);
    expect(token.split('.')[5]).toBe(
      expectedMac(token, 'anon', ['00000000-0000-4000-8000-0000000000c1', 'Bo', 'Ng', 'bo@example.test', null, '2027-01-15', null]),
    );
  });

  it('resource enquiry: signed-in only; anon is refused before any RPC', async () => {
    const anon = client(null);
    await expect(submitResourceEnquiry(anon.supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'resource_enquiry'), 'tas-templates')).rejects.toMatchObject({ code: 'identity' });
    expect(anon.rpc).not.toHaveBeenCalled();
    const user = client(USER);
    await submitResourceEnquiry(user.supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'resource_enquiry'), 'tas-templates');
    expect(user.rpc.mock.calls[0][0]).toBe('submit_resource_enquiry');
  });

  it('refuses a permit for another action, a look-alike permit, or a reused permit, without calling the database', async () => {
    const { supabase, rpc } = client(null);
    const bookingPermit = createSubmissionPermit({ keyId: 'k1', key: KEY }, 'booking');
    await expect(submitContactEnquiry(supabase, bookingPermit, contact)).rejects.toMatchObject({ code: 'permit' });
    const fake = { action: 'contact' as const, mint: () => 'v2.x' };
    await expect(submitContactEnquiry(supabase, fake, contact)).rejects.toMatchObject({ code: 'permit' });
    expect(rpc).not.toHaveBeenCalled();
    const permit = createSubmissionPermit({ keyId: 'k1', key: KEY }, 'contact');
    await submitContactEnquiry(supabase, permit, contact);
    await expect(submitContactEnquiry(supabase, permit, contact)).rejects.toThrow('already used');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('fails closed when the session cannot be verified, and reports database errors by code only', async () => {
    const broken = client(null, null, true);
    await expect(submitContactEnquiry(broken.supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'contact'), contact)).rejects.toMatchObject({ code: 'identity' });
    expect(broken.rpc).not.toHaveBeenCalled();
    const refused = client(null, { code: '42501' });
    const error = await submitContactEnquiry(refused.supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'contact'), contact).catch((e) => e);
    expect(error).toBeInstanceOf(SubmissionWriteError);
    expect(error.code).toBe('42501');
    expect(String(error.message)).not.toContain('ana@example.test');
  });

  it('rejects a malformed booking date before minting', async () => {
    const { supabase, rpc } = client(null);
    await expect(
      submitConsultationRequest(supabase, createSubmissionPermit({ keyId: 'k1', key: KEY }, 'booking'), {
        serviceId: '00000000-0000-4000-8000-0000000000c1', firstName: 'Bo', lastName: 'Ng', email: 'bo@example.test', phone: null, preferredDate: '15/01/2027', message: null,
      }),
    ).rejects.toMatchObject({ code: '22007' });
    expect(rpc).not.toHaveBeenCalled();
  });
});
