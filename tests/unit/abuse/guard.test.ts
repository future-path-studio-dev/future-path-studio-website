import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/headers', () => ({
  headers: async () => {
    throw new Error('guard tests pass headers explicitly');
  },
}));

const { buildAbuseConfig } = await import('@/features/abuse/config');
const { guardAction } = await import('@/features/abuse/guard');
const { mintGateToken, payloadDigest, readGateKey } = await import('@/features/submissions/gateToken');
const { isSubmissionPermit } = await import('@/features/submissions/permit');
import type { AbuseConfig } from '@/features/abuse/config';
import type { CaptchaResult, RateLimitResult } from '@/features/abuse/types';

const vercelHeaders = new Headers({ 'x-vercel-forwarded-for': '203.0.113.7' });
const GATE_HEX = 'ab'.repeat(32);

function enforcing(overrides: { limiter?: (key: string, limit: number) => RateLimitResult; captcha?: CaptchaResult; gate?: boolean } = {}) {
  const counts = new Map<string, number>();
  const consume = vi.fn(async (key: string, limit: number) => {
    if (overrides.limiter) return overrides.limiter(key, limit);
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return n > limit ? ({ status: 'limited', retryAfterSeconds: 30 } as const) : ({ status: 'allowed' } as const);
  });
  const verify = vi.fn(async () => overrides.captcha ?? ({ status: 'passed' } as const));
  const config: AbuseConfig = {
    mode: 'enforcing',
    limiter: { consume },
    captcha: { verify },
    keySecret: 'k'.repeat(32),
    gate: overrides.gate === false ? null : { keyId: 'k1', key: Buffer.from(GATE_HEX, 'hex') },
    onVercel: true,
  };
  return { config, consume, verify };
}

describe('guardAction', () => {
  it('fails closed when protection is misconfigured, without calling any provider', async () => {
    const result = await guardAction('contact', {}, { config: { mode: 'misconfigured', problems: ['x'] }, headers: vercelHeaders });
    expect(result).toEqual({ status: 'unavailable' });
  });

  it('allows a contact submission after rate limit and CAPTCHA, and issues a single-use permit for its action', async () => {
    const { config, consume, verify } = enforcing();
    const result = await guardAction('contact', { captchaToken: 'tok' }, { config, headers: vercelHeaders });
    expect(result.status).toBe('allowed');
    const permit = result.status === 'allowed' ? result.permit : null;
    expect(isSubmissionPermit(permit)).toBe(true);
    expect(permit?.action).toBe('contact');
    expect(permit?.mint({ subject: 'anon', payload: ['a'] })).toMatch(/^v2\.k1\.contact\.\d{10}\.[0-9a-f-]{36}\.[0-9a-f]{64}$/);
    expect(() => permit?.mint({ subject: 'anon', payload: ['a'] })).toThrow('already used');
    expect(consume).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith({ token: 'tok', action: 'contact', remoteIp: '203.0.113.7' });
  });

  it('limits the 6th contact submission from one IP per hour, and checks the limit before the CAPTCHA', async () => {
    const { config, verify } = enforcing();
    for (let i = 0; i < 5; i++) expect((await guardAction('contact', { captchaToken: 't' }, { config, headers: vercelHeaders })).status).toBe('allowed');
    verify.mockClear();
    expect(await guardAction('contact', { captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'rate_limited', retryAfterSeconds: 30 });
    expect(verify).not.toHaveBeenCalled();
    // Another IP has its own bucket.
    expect((await guardAction('contact', { captchaToken: 't' }, { config, headers: new Headers({ 'x-vercel-forwarded-for': '198.51.100.9' }) })).status).toBe('allowed');
  });

  it('limits sign-in per email across different IPs (5 per 15 minutes)', async () => {
    const { config } = enforcing();
    for (let i = 0; i < 5; i++) {
      const h = new Headers({ 'x-vercel-forwarded-for': `198.51.100.${i + 1}` });
      expect((await guardAction('sign_in', { email: 'victim@example.com' }, { config, headers: h })).status).toBe('allowed');
    }
    const h = new Headers({ 'x-vercel-forwarded-for': '198.51.100.99' });
    expect((await guardAction('sign_in', { email: ' VICTIM@example.com ' }, { config, headers: h })).status).toBe('rate_limited');
  });

  it('fails closed when the limiter is unavailable (outage or timeout)', async () => {
    const { config, verify } = enforcing({ limiter: () => ({ status: 'unavailable' }) });
    expect(await guardAction('contact', { captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    expect(await guardAction('sign_in', { email: 'a@example.com' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('maps CAPTCHA rejections to captcha_failed and CAPTCHA outages to unavailable', async () => {
    let { config } = enforcing({ captcha: { status: 'rejected', reason: 'expired_or_spent' } });
    expect(await guardAction('booking', { captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'captcha_failed' });
    ({ config } = enforcing({ captcha: { status: 'unavailable' } }));
    expect(await guardAction('booking', { captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
  });

  it('passes the token on for Supabase to verify on auth actions, without verifying (single use)', async () => {
    const { config, verify } = enforcing();
    expect(await guardAction('sign_in', { email: 'a@example.com', captchaToken: 'tok' }, { config, headers: vercelHeaders })).toEqual({
      status: 'allowed',
      captchaToken: 'tok',
      permit: null,
    });
    expect(await guardAction('register', { captchaToken: 'x'.repeat(2049) }, { config, headers: vercelHeaders })).toEqual({ status: 'captcha_failed' });
    expect(verify).not.toHaveBeenCalled();
  });

  it('refuses public submissions without a gate key (the database would refuse the write), but not auth actions', async () => {
    const { config, consume, verify } = enforcing({ gate: false });
    for (const action of ['contact', 'booking', 'resource_enquiry'] as const) {
      expect(await guardAction(action, { userId: 'u1', captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    }
    expect(consume).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect((await guardAction('sign_in', { email: 'a@example.com' }, { config, headers: vercelHeaders })).status).toBe('allowed');
  });

  it('refuses rather than skipping a limit when the identity is missing', async () => {
    const { config, consume } = enforcing();
    expect(await guardAction('sign_in', {}, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    expect(await guardAction('resource_enquiry', { captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    expect((await guardAction('resource_enquiry', { userId: 'u1', captchaToken: 't' }, { config, headers: vercelHeaders })).status).toBe('allowed');
    expect(consume).toHaveBeenCalledTimes(2);
  });

  it('off Vercel, every visitor shares one IP bucket (forged headers do not help)', async () => {
    const { config } = enforcing();
    const local = { ...config, onVercel: false } as AbuseConfig;
    for (let i = 0; i < 5; i++) {
      const forged = new Headers({ 'x-forwarded-for': `192.0.2.${i}` });
      expect((await guardAction('contact', { captchaToken: 't' }, { config: local, headers: forged })).status).toBe('allowed');
    }
    expect((await guardAction('contact', { captchaToken: 't' }, { config: local, headers: new Headers({ 'x-forwarded-for': '192.0.2.200' }) })).status).toBe('rate_limited');
  });
});

describe('buildAbuseConfig', () => {
  const full = {
    UPSTASH_REDIS_REST_URL: 'https://db.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'token',
    RATE_LIMIT_KEY_SECRET: 'r'.repeat(32),
    TURNSTILE_SECRET_KEY: 'secret',
    TURNSTILE_ALLOWED_HOSTNAMES: 'futurepathstudio.com, www.futurepathstudio.com',
  };
  it('uses the development limiter only for NODE_ENV=development with nothing configured', () => {
    expect(buildAbuseConfig({ NODE_ENV: 'development' }).mode).toBe('development');
    expect(buildAbuseConfig({ NODE_ENV: 'production' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ NODE_ENV: 'test' }).mode).toBe('misconfigured');
  });
  it('treats a partial configuration as misconfigured, even in development, and names only the missing variables', () => {
    const config = buildAbuseConfig({ NODE_ENV: 'development', UPSTASH_REDIS_REST_URL: 'https://db.upstash.io' });
    expect(config).toEqual({ mode: 'misconfigured', problems: expect.arrayContaining(['UPSTASH_REDIS_REST_TOKEN missing']) });
    expect(JSON.stringify(config)).not.toContain('db.upstash.io');
  });
  it('rejects a non-https store URL, a short key secret, and a Turnstile test secret on any Vercel deployment', () => {
    expect(buildAbuseConfig({ ...full, UPSTASH_REDIS_REST_URL: 'http://db.upstash.io' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, RATE_LIMIT_KEY_SECRET: 'short' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', VERCEL_ENV: 'production' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', VERCEL_ENV: 'preview' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', VERCEL: '1' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', VERCEL_ENV: 'preview' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, NEXT_PUBLIC_TURNSTILE_SITE_KEY: '3x00000000000000000000FF', VERCEL: '1' }).mode).toBe('misconfigured');
    // Local development and CI against the local stack may use the test keys.
    expect(buildAbuseConfig({ ...full, TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA' }).mode).toBe('enforcing');
  });
  it('enforces with a complete configuration; the gate key may be absent (public submissions are then refused) but must be valid when set', () => {
    expect(buildAbuseConfig({ ...full, NODE_ENV: 'production', VERCEL: '1' })).toMatchObject({ mode: 'enforcing', onVercel: true, gate: null });
    expect(buildAbuseConfig({ ...full, SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: 'abc' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: GATE_HEX })).toMatchObject({ mode: 'enforcing', gate: { keyId: 'k1' } });
  });
});

describe('gate token', () => {
  it('is signed exactly as the database verifies it (v2: action, expiry, nonce, subject and payload digest)', () => {
    const key = readGateKey({ SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: GATE_HEX });
    if (!key || key === 'invalid') throw new Error('key');
    const payload = ['svc', 'Ana', null, 'Zoë'];
    const nonce = '11111111-2222-4333-8444-555555555555';
    const token = mintGateToken(key, 'booking', { subject: 'anon', payload }, { nowSeconds: 1_800_000_000, nonce });
    const digest = payloadDigest(payload);
    // NULL -> "~"; lengths are UTF-8 bytes ("Zoë" is 4 bytes).
    expect(digest).toBe(createHash('sha256').update('3:svc|3:Ana|~|4:Zoë').digest('hex'));
    const message = `v2|k1|booking|1800000060|${nonce}|anon|${digest}`;
    expect(token).toBe(`v2.k1.booking.1800000060.${nonce}.${createHmac('sha256', Buffer.from(GATE_HEX, 'hex')).update(message).digest('hex')}`);
    // The token carries no subject, values or digest.
    expect(token).not.toContain('Ana');
    expect(token).not.toContain(digest);
  });
  it('length-prefixes fields so shifted boundaries give different digests', () => {
    expect(payloadDigest(['Gate|X', 'Anon'])).not.toBe(payloadDigest(['Gate', 'X|Anon']));
    expect(payloadDigest([null])).not.toBe(payloadDigest(['']));
    expect(payloadDigest(['~'])).not.toBe(payloadDigest([null]));
  });
  it('rejects malformed key settings', () => {
    expect(readGateKey({})).toBeNull();
    expect(readGateKey({ SUBMISSION_GATE_KEY_ID: 'K1!', SUBMISSION_GATE_KEY: GATE_HEX })).toBe('invalid');
    expect(readGateKey({ SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: 'ab'.repeat(16) })).toBe('invalid');
    expect(readGateKey({ SUBMISSION_GATE_KEY: GATE_HEX })).toBe('invalid');
  });
});
