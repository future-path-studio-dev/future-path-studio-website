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
    testKeys: false,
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

  const from = (ip: string) => new Headers({ 'x-vercel-forwarded-for': ip });
  const signIn = (config: AbuseConfig, ip: string, email: string) => guardAction('sign_in', { email, captchaToken: 't' }, { config, headers: from(ip) });

  it('limits repeated sign-in attempts from one source on one email (5 per 15 minutes), however the email is written', async () => {
    const { config } = enforcing();
    for (const email of ['ana@example.com', ' ANA@example.com', 'Ana@Example.com ', 'ana@EXAMPLE.com', 'ana@example.com']) {
      expect((await signIn(config, '203.0.113.7', email)).status).toBe('allowed');
    }
    expect((await signIn(config, '203.0.113.7', ' ANA@EXAMPLE.COM ')).status).toBe('rate_limited');
  });

  it('one source cannot use up the sign-in allowance of another source for the same email', async () => {
    const { config } = enforcing();
    for (let attacker = 1; attacker <= 20; attacker++) {
      for (let i = 0; i < 6; i++) await signIn(config, `198.51.100.${attacker}`, 'victim@example.com');
      expect((await signIn(config, `198.51.100.${attacker}`, 'victim@example.com')).status).toBe('rate_limited');
    }
    for (let i = 0; i < 5; i++) expect((await signIn(config, '203.0.113.7', 'victim@example.com')).status).toBe('allowed');
  });

  it('changing the email does not get round the per-IP sign-in limit (10 per 15 minutes)', async () => {
    const { config } = enforcing();
    for (let i = 0; i < 10; i++) expect((await signIn(config, '203.0.113.7', `user${i}@example.com`)).status).toBe('allowed');
    expect((await signIn(config, '203.0.113.7', 'another@example.com')).status).toBe('rate_limited');
  });

  it('changing the address within one IPv6 /64 does not get round either sign-in limit', async () => {
    const { config } = enforcing();
    for (let i = 1; i <= 5; i++) expect((await signIn(config, `2001:db8:1:2::${i}`, 'ana@example.com')).status).toBe('allowed');
    expect((await signIn(config, '2001:db8:1:2:ffff::1', 'ana@example.com')).status).toBe('rate_limited');
    expect((await signIn(config, '2001:db8:1:3::1', 'ana@example.com')).status).toBe('allowed');

    // The /64 is only for counting: Cloudflare gets the visitor's own address.
    const other = enforcing();
    for (const ip of ['2001:db8:1:2::1', '2001:db8:1:2:ffff::1', '::ffff:203.0.113.7', '203.0.113.7']) {
      await guardAction('contact', { captchaToken: 'tok' }, { config: other.config, headers: from(ip) });
      expect(other.verify).toHaveBeenLastCalledWith({ token: 'tok', action: 'contact', remoteIp: ip });
    }
    const keys = other.consume.mock.calls.map(([key]) => key);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).toBe(keys[3]);
    expect(keys[0]).not.toBe(keys[2]);
  });

  it('allows exactly the limit when attempts arrive at the same time', async () => {
    const { config } = enforcing();
    const results = await Promise.all(Array.from({ length: 30 }, () => signIn(config, '203.0.113.7', 'ana@example.com')));
    expect(results.filter((r) => r.status === 'allowed')).toHaveLength(5);
  });

  it('keeps the email limit on password-reset requests across sources (recovery emails, 3 per hour)', async () => {
    const { config } = enforcing();
    const reset = (ip: string) => guardAction('password_reset_request', { email: 'ana@example.com', captchaToken: 't' }, { config, headers: from(ip) });
    for (let i = 1; i <= 3; i++) expect((await reset(`198.51.100.${i}`)).status).toBe('allowed');
    expect((await reset('198.51.100.4')).status).toBe('rate_limited');
  });

  it('refuses a Vercel request without a valid visitor address instead of sharing one allowance, logging no values', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { config, consume, verify } = enforcing();
    for (const headers of [
      new Headers(),
      new Headers({ 'x-vercel-forwarded-for': 'not-an-ip', 'x-forwarded-for': '203.0.113.7' }),
      new Headers({ 'x-vercel-forwarded-for': '' }),
      new Headers({ 'x-real-ip': '203.0.113.7', forwarded: 'for=203.0.113.7', 'cf-connecting-ip': '203.0.113.7' }),
    ]) {
      for (const action of ['sign_in', 'register', 'password_reset_request', 'password_reset', 'email_confirm', 'contact', 'booking', 'resource_enquiry'] as const) {
        expect(await guardAction(action, { email: 'a@example.com', userId: 'u1', captchaToken: 't' }, { config, headers })).toEqual({ status: 'unavailable' });
      }
    }
    expect(consume).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/not-an-ip|203\.0\.113|example\.com/);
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

  it('refuses a missing, empty, malformed or oversized token on every auth action Supabase verifies, after counting the attempt', async () => {
    const { config, consume, verify } = enforcing({ limiter: () => ({ status: 'allowed' }) });
    const bad = [undefined, null, '', ' ', 'has space', 'line\nbreak', 'nul\0', 'tökén', 42, { a: 1 }, ['t'], new File(['x'], 't'), 'x'.repeat(2049)];
    for (const action of ['sign_in', 'register', 'password_reset_request'] as const) {
      for (const captchaToken of bad) {
        expect(await guardAction(action, { email: 'a@example.com', captchaToken }, { config, headers: vercelHeaders })).toEqual({ status: 'captcha_failed' });
      }
      const longest = 'x'.repeat(2048);
      expect(await guardAction(action, { email: 'a@example.com', captchaToken: longest }, { config, headers: vercelHeaders })).toMatchObject({ status: 'allowed', captchaToken: longest });
    }
    expect(consume).toHaveBeenCalled(); // floods of bad tokens are still rate limited
    expect(verify).not.toHaveBeenCalled();
  });

  it('does not ask for a token on email confirmation or recovery completion (bound to an emailed token)', async () => {
    const { config, verify } = enforcing();
    for (const action of ['email_confirm', 'password_reset'] as const) {
      expect(await guardAction(action, {}, { config, headers: vercelHeaders })).toEqual({ status: 'allowed', captchaToken: undefined, permit: null });
    }
    expect(verify).not.toHaveBeenCalled();
  });

  it('allows a missing token only in local development mode, where there is no widget', async () => {
    const config = buildAbuseConfig({ NODE_ENV: 'development' });
    expect(config.mode).toBe('development');
    expect((await guardAction('sign_in', { email: 'a@example.com' }, { config, headers: new Headers() })).status).toBe('allowed');
    expect((await guardAction('register', { captchaToken: 'has space' }, { config, headers: new Headers() })).status).toBe('captcha_failed');
  });

  it('issues no permit when the CAPTCHA is missing, rejected or unavailable, so nothing can be written', async () => {
    for (const captcha of [{ status: 'rejected', reason: 'missing' }, { status: 'rejected', reason: 'invalid' }, { status: 'unavailable' }] as const) {
      const { config } = enforcing({ captcha });
      for (const action of ['contact', 'booking', 'resource_enquiry'] as const) {
        const result = await guardAction(action, { userId: 'u1' }, { config, headers: vercelHeaders });
        expect(result.status).not.toBe('allowed');
        expect(result).not.toHaveProperty('permit');
      }
    }
  });

  it('refuses public submissions without a gate key (the database would refuse the write), but not auth actions', async () => {
    const { config, consume, verify } = enforcing({ gate: false });
    for (const action of ['contact', 'booking', 'resource_enquiry'] as const) {
      expect(await guardAction(action, { userId: 'u1', captchaToken: 't' }, { config, headers: vercelHeaders })).toEqual({ status: 'unavailable' });
    }
    expect(consume).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect((await guardAction('sign_in', { email: 'a@example.com', captchaToken: 't' }, { config, headers: vercelHeaders })).status).toBe('allowed');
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
  // Made-up values in the shape of real ones.
  const full = {
    NODE_ENV: 'production',
    VERCEL: '1',
    UPSTASH_REDIS_REST_URL: 'https://db.upstash.io',
    UPSTASH_REDIS_REST_TOKEN: 'token',
    RATE_LIMIT_KEY_SECRET: 'k'.repeat(32),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAAAAASITEKEYexample1',
    TURNSTILE_SECRET_KEY: '0x4AAAAAAASECRETexampleexample12345',
    TURNSTILE_ALLOWED_HOSTNAMES: 'futurepathstudio.com, www.futurepathstudio.com',
  };
  const TEST_SITE_KEY = '1x00000000000000000000AA';
  const TEST_SECRET = '1x0000000000000000000000000000000AA';
  const local = {
    ...full,
    VERCEL: undefined,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: TEST_SITE_KEY,
    TURNSTILE_SECRET_KEY: TEST_SECRET,
    TURNSTILE_ALLOWED_HOSTNAMES: 'localhost',
    TURNSTILE_ALLOW_TEST_KEYS: 'true',
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  };
  const problems = (env: Record<string, string | undefined>, built?: Parameters<typeof buildAbuseConfig>[2]) => {
    const config = buildAbuseConfig(env, fetch, built);
    return config.mode === 'misconfigured' ? config.problems.join('; ') : config.mode;
  };

  it('uses the development limiter only for NODE_ENV=development with nothing configured, and never on Vercel', () => {
    expect(buildAbuseConfig({ NODE_ENV: 'development' }).mode).toBe('development');
    expect(buildAbuseConfig({ NODE_ENV: 'production' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ NODE_ENV: 'test' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({}).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ NODE_ENV: 'development', VERCEL_ENV: 'preview' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ NODE_ENV: 'production', TURNSTILE_ALLOW_TEST_KEYS: 'true' }).mode).toBe('misconfigured');
  });

  it('enforces with a complete real configuration; the gate key may be absent (public submissions are then refused) but must be valid when set', () => {
    expect(buildAbuseConfig({ ...full, VERCEL: '1', VERCEL_ENV: 'preview' })).toMatchObject({ mode: 'enforcing', onVercel: true, gate: null, testKeys: false });
    expect(buildAbuseConfig(full).mode).toBe('enforcing');
    expect(buildAbuseConfig({ ...full, SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: 'abc' }).mode).toBe('misconfigured');
    expect(buildAbuseConfig({ ...full, SUBMISSION_GATE_KEY_ID: 'k1', SUBMISSION_GATE_KEY: GATE_HEX })).toMatchObject({ mode: 'enforcing', gate: { keyId: 'k1' } });
  });

  it('refuses real keys when Vercel\'s system variable is missing or odd: visitor addresses could not be trusted', () => {
    for (const NODE_ENV of ['production', 'development']) {
      for (const VERCEL of [undefined, '', '0', 'true']) expect(problems({ ...full, NODE_ENV, VERCEL })).toMatch(/^VERCEL is not 1/);
    }
    // Only partly visible system variables are not enough either.
    expect(problems({ ...full, VERCEL: undefined, VERCEL_ENV: 'production', VERCEL_URL: 'x.vercel.app' })).toMatch(/^VERCEL is not 1/);
    // Isolated local testing needs no Vercel variable.
    expect(problems(local)).toBe('enforcing');
  });

  it('refuses when any one variable is missing, empty or only whitespace, even in development, naming it without its value', () => {
    for (const name of Object.keys(full).filter((key) => key !== 'NODE_ENV' && key !== 'VERCEL')) {
      for (const missing of [undefined, '', '  \t']) {
        for (const NODE_ENV of ['production', 'development']) expect(problems({ ...full, NODE_ENV, [name]: missing })).toBe(`${name} missing`);
      }
    }
  });

  it('rejects invalid values, and never repeats a value in the reported problems', () => {
    const cases: [Partial<typeof full>, string][] = [
      [{ UPSTASH_REDIS_REST_URL: 'http://db.upstash.io' }, 'UPSTASH_REDIS_REST_URL must use https'],
      [{ UPSTASH_REDIS_REST_URL: 'not-a-url' }, 'UPSTASH_REDIS_REST_URL invalid'],
      [{ RATE_LIMIT_KEY_SECRET: 'k9k9k9' }, 'RATE_LIMIT_KEY_SECRET too short'],
      [{ TURNSTILE_SECRET_KEY: 'truncated' }, 'TURNSTILE_SECRET_KEY invalid'],
      [{ TURNSTILE_SECRET_KEY: '"0x4AAAAAAASECRETexampleexample12345"' }, 'TURNSTILE_SECRET_KEY invalid'],
      [{ NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'truncated' }, 'NEXT_PUBLIC_TURNSTILE_SITE_KEY invalid'],
      [{ TURNSTILE_SECRET_KEY: full.NEXT_PUBLIC_TURNSTILE_SITE_KEY }, 'TURNSTILE_SECRET_KEY is the sitekey'],
    ];
    for (const [change, expected] of cases) {
      const reported = problems({ ...full, ...change });
      expect(reported).toBe(expected);
      for (const value of Object.values(change)) expect(reported).not.toContain(value);
    }
    for (const hostnames of ['*.vercel.app', 'https://futurepathstudio.com', 'localhost:3000', ',', 'a.com, b.com/path']) {
      expect(problems({ ...full, TURNSTILE_ALLOWED_HOSTNAMES: hostnames })).toMatch(/^TURNSTILE_ALLOWED_HOSTNAMES invalid/);
    }
  });

  it('checks the sitekey compiled into the build, and refuses a different one at runtime', () => {
    const runtimeAbsent = { ...full, NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined };
    expect(problems(runtimeAbsent, { siteKey: full.NEXT_PUBLIC_TURNSTILE_SITE_KEY })).toBe('enforcing');
    expect(problems(full, { siteKey: '0x4AAAAAAAANOTHERexample1' })).toMatch(/differs between build and runtime/);
    // A test key baked into the browser bundle is caught even if the runtime value is real or hidden.
    expect(problems(full, { siteKey: TEST_SITE_KEY })).toMatch(/mix a test key/);
    expect(problems(runtimeAbsent, { siteKey: TEST_SITE_KEY })).toMatch(/mix a test key/);
  });

  describe('Cloudflare test keys', () => {
    it('are refused by default: no Vercel variable is needed to refuse them', () => {
      const { TURNSTILE_ALLOW_TEST_KEYS: _omitted, ...noOptIn } = local;
      expect(_omitted).toBe('true');
      for (const NODE_ENV of ['production', 'development', 'test']) expect(problems({ ...noOptIn, NODE_ENV })).toBe('Turnstile test keys need TURNSTILE_ALLOW_TEST_KEYS (local or CI only)');
      for (const optIn of ['', '1', 'TRUE', 'yes', 'false']) expect(problems({ ...local, TURNSTILE_ALLOW_TEST_KEYS: optIn })).toMatch(/need TURNSTILE_ALLOW_TEST_KEYS/);
    });

    it('work with the explicit opt-in on this machine, including a production build', () => {
      for (const NODE_ENV of ['production', 'development', 'test']) expect(buildAbuseConfig({ ...local, NODE_ENV })).toMatchObject({ mode: 'enforcing', testKeys: true });
      expect(problems({ ...local, TURNSTILE_ALLOWED_HOSTNAMES: 'localhost,127.0.0.1', NEXT_PUBLIC_SUPABASE_URL: undefined })).toBe('enforcing');
    });

    it('are refused on Vercel even with the opt-in, whichever system variable is visible', () => {
      for (const name of ['VERCEL', 'VERCEL_ENV', 'VERCEL_TARGET_ENV', 'VERCEL_URL', 'VERCEL_REGION', 'VERCEL_DEPLOYMENT_ID']) {
        expect(problems({ ...local, [name]: name === 'VERCEL' ? '1' : 'preview' })).toBe('Turnstile test keys on a Vercel deployment');
      }
      expect(problems({ ...local, VERCEL: '1', VERCEL_ENV: 'production' })).toMatch(/on a Vercel deployment/);
    });

    it('are refused with an ordinary deployment configuration, even with the opt-in on and the Vercel variables hidden', () => {
      expect(problems({ ...local, TURNSTILE_ALLOWED_HOSTNAMES: 'dev.futurepathstudio.com' })).toMatch(/localhost only/);
      expect(problems({ ...local, TURNSTILE_ALLOWED_HOSTNAMES: 'localhost,dev.futurepathstudio.com' })).toMatch(/localhost only/);
      expect(problems({ ...local, NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co' })).toMatch(/local NEXT_PUBLIC_SUPABASE_URL/);
      expect(problems({ ...local, NEXT_PUBLIC_SUPABASE_URL: 'https://localhost.evil.example' })).toMatch(/local NEXT_PUBLIC_SUPABASE_URL/);
      expect(problems(local, { supabaseUrl: 'https://project.supabase.co' })).toMatch(/local NEXT_PUBLIC_SUPABASE_URL/);
    });

    it('are never mixed with real keys, opt-in or not', () => {
      for (const base of [local, full]) {
        expect(problems({ ...base, NEXT_PUBLIC_TURNSTILE_SITE_KEY: TEST_SITE_KEY, TURNSTILE_SECRET_KEY: full.TURNSTILE_SECRET_KEY })).toMatch(/mix a test key with a real key/);
        expect(problems({ ...base, NEXT_PUBLIC_TURNSTILE_SITE_KEY: full.NEXT_PUBLIC_TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY: TEST_SECRET })).toMatch(/mix a test key with a real key/);
      }
    });

    it('opt-in does not loosen anything for real keys', async () => {
      const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ success: true, hostname: 'example.com' })));
      const config = buildAbuseConfig({ ...full, TURNSTILE_ALLOW_TEST_KEYS: 'true' }, fetchImpl as typeof fetch);
      expect(config).toMatchObject({ mode: 'enforcing', testKeys: false });
      const result = config.mode === 'enforcing' ? await config.captcha.verify({ token: 't', action: 'contact', remoteIp: null }) : null;
      expect(result?.status).toBe('rejected');
    });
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
