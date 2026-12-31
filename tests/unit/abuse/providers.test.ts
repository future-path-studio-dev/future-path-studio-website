import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { clientIp } from '@/features/abuse/clientIp';
import { rateLimitKey } from '@/features/abuse/keys';
import { createMemoryRateLimiter } from '@/features/abuse/memoryLimiter';
import { createTurnstileVerifier, isTurnstileTestKey } from '@/features/abuse/turnstile';
import { createUpstashRateLimiter } from '@/features/abuse/upstash';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const hanging = (_url: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));

describe('clientIp (trusted proxy headers)', () => {
  const h = (values: Record<string, string>) => new Headers(values);
  it('uses x-vercel-forwarded-for on Vercel, first value only', () => {
    expect(clientIp(h({ 'x-vercel-forwarded-for': '203.0.113.7, 10.0.0.1', 'x-forwarded-for': '198.51.100.1' }), { onVercel: true })).toBe('203.0.113.7');
  });
  it('falls back to x-forwarded-for on Vercel (Vercel overwrites it)', () => {
    expect(clientIp(h({ 'x-forwarded-for': '2001:db8::1' }), { onVercel: true })).toBe('2001:db8::1');
  });
  it('never trusts forwarding headers off Vercel: one shared bucket', () => {
    expect(clientIp(h({ 'x-vercel-forwarded-for': '203.0.113.7', 'x-forwarded-for': '203.0.113.8' }), { onVercel: false })).toBe('unknown');
  });
  it('treats a value that is not an IP address as unknown', () => {
    expect(clientIp(h({ 'x-vercel-forwarded-for': 'evil<script>' }), { onVercel: true })).toBe('unknown');
    expect(clientIp(h({}), { onVercel: true })).toBe('unknown');
  });
});

describe('rateLimitKey', () => {
  it('contains no raw email or IP and normalises emails', () => {
    const key = rateLimitKey('s'.repeat(32), 'sign_in', 'email', ' Client@Example.COM ');
    expect(key).toMatch(/^fps:rl:v1:sign_in:email:[0-9a-f]{64}$/);
    expect(key.toLowerCase()).not.toContain('example');
    expect(key).toBe(rateLimitKey('s'.repeat(32), 'sign_in', 'email', 'client@example.com'));
    expect(rateLimitKey('s'.repeat(32), 'sign_in', 'ip', '203.0.113.7')).not.toContain('203.0.113.7');
  });
  it('depends on the secret and the action', () => {
    expect(rateLimitKey('a'.repeat(32), 'sign_in', 'ip', '1.1.1.1')).not.toBe(rateLimitKey('b'.repeat(32), 'sign_in', 'ip', '1.1.1.1'));
    expect(rateLimitKey('a'.repeat(32), 'sign_in', 'ip', '1.1.1.1')).not.toBe(rateLimitKey('a'.repeat(32), 'register', 'ip', '1.1.1.1'));
  });
});

describe('Turnstile verifier', () => {
  const options = { secret: 'real-secret-value', allowedHostnames: ['futurepathstudio.com'] };
  const ok = { success: true, hostname: 'futurepathstudio.com', action: 'contact', 'error-codes': [] };

  it('rejects a missing, non-string or over-long token without calling Cloudflare', async () => {
    const fetchImpl = vi.fn();
    const v = createTurnstileVerifier({ ...options, fetchImpl });
    expect(await v.verify({ token: undefined, action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'missing' });
    expect(await v.verify({ token: '', action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'missing' });
    expect(await v.verify({ token: { a: 1 }, action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'malformed' });
    expect(await v.verify({ token: 'x'.repeat(2049), action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'malformed' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('passes a valid token for the right action and hostname, sending secret, token, IP and an idempotency key', async () => {
    const fetchImpl = vi.fn(async () => json(ok));
    const v = createTurnstileVerifier({ ...options, fetchImpl });
    expect(await v.verify({ token: 'tok', action: 'contact', remoteIp: '203.0.113.7' })).toEqual({ status: 'passed' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ secret: 'real-secret-value', response: 'tok', remoteip: '203.0.113.7' });
    expect(body.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects a token issued for another action or hostname', async () => {
    let v = createTurnstileVerifier({ ...options, fetchImpl: async () => json({ ...ok, action: 'login' }) });
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'action_mismatch' });
    v = createTurnstileVerifier({ ...options, fetchImpl: async () => json({ ...ok, hostname: 'evil.example' }) });
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'hostname_mismatch' });
  });

  it('maps expired or replayed tokens and invalid tokens to rejections', async () => {
    let v = createTurnstileVerifier({ ...options, fetchImpl: async () => json({ success: false, 'error-codes': ['timeout-or-duplicate'] }) });
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'expired_or_spent' });
    v = createTurnstileVerifier({ ...options, fetchImpl: async () => json({ success: false, 'error-codes': ['invalid-input-response'] }) });
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'rejected', reason: 'invalid' });
  });

  it('fails closed on our own configuration errors, HTTP errors, network errors and timeouts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fetchImpl of [
      async () => json({ success: false, 'error-codes': ['invalid-input-secret'] }),
      async () => json({}, 502),
      async () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const v = createTurnstileVerifier({ ...options, fetchImpl: fetchImpl as typeof fetch });
      expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'unavailable' });
    }
    const v = createTurnstileVerifier({ ...options, timeoutMs: 50, fetchImpl: hanging as typeof fetch });
    const started = Date.now();
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'unavailable' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('retries internal-error once with the same idempotency key', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ success: false, 'error-codes': ['internal-error'] }))
      .mockResolvedValueOnce(json(ok));
    const v = createTurnstileVerifier({ ...options, fetchImpl });
    expect(await v.verify({ token: 't', action: 'contact', remoteIp: null })).toEqual({ status: 'passed' });
    const keys = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)).idempotency_key);
    expect(keys[0]).toBe(keys[1]);
  });

  it('recognises test keys, and accepts their response shape only when the configuration allows it', async () => {
    const testShape = async () => json({ success: true, hostname: 'example.com', 'error-codes': [] });
    const sitekeys = ['1x00000000000000000000AA', '2x00000000000000000000AB', '1x00000000000000000000BB', '2x00000000000000000000BB', '3x00000000000000000000FF'];
    const secrets = ['1', '2', '3'].map((n) => `${n}x0000000000000000000000000000000AA`);
    for (const key of [...sitekeys, ...secrets, '1x000000000000000000000000AA']) expect(isTurnstileTestKey(key)).toBe(true);
    expect(isTurnstileTestKey('0x4AAAAAAABkMYinukE8nzY')).toBe(false);
    let v = createTurnstileVerifier({ ...options, secret: secrets[0], acceptTestResponses: true, fetchImpl: testShape });
    expect(await v.verify({ token: 'XXXX.DUMMY.TOKEN.XXXX', action: 'contact', remoteIp: null })).toEqual({ status: 'passed' });
    // A test secret alone is not enough.
    v = createTurnstileVerifier({ ...options, secret: secrets[0], fetchImpl: testShape });
    expect((await v.verify({ token: 't', action: 'contact', remoteIp: null })).status).toBe('rejected');
  });

  it('never logs the token', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const v = createTurnstileVerifier({ ...options, fetchImpl: async () => json({ success: false, 'error-codes': ['bad-request'] }) });
    await v.verify({ token: 'SECRET-TOKEN-VALUE', action: 'contact', remoteIp: '203.0.113.7' });
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/SECRET-TOKEN-VALUE|real-secret-value|203\.0\.113\.7/);
  });
});

describe('Upstash REST rate limiter', () => {
  const config = { url: 'https://example-db.upstash.io/', token: 'rest-token' };
  const counts = (count: number, ttl = 59000) => json([{ result: count === 1 ? 'OK' : null }, { result: count }, { result: ttl }]);

  it('sends one atomic SET PX NX / INCR / PTTL transaction with the bearer token', async () => {
    const fetchImpl = vi.fn(async () => counts(1));
    const limiter = createUpstashRateLimiter({ ...config, fetchImpl });
    expect(await limiter.consume('fps:rl:v1:contact:ip:abc', 5, 3600)).toEqual({ status: 'allowed' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://example-db.upstash.io/multi-exec');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer rest-token');
    expect(JSON.parse(String(init.body))).toEqual([
      ['SET', 'fps:rl:v1:contact:ip:abc', '0', 'PX', '3600000', 'NX'],
      ['INCR', 'fps:rl:v1:contact:ip:abc'],
      ['PTTL', 'fps:rl:v1:contact:ip:abc'],
    ]);
  });

  it('allows up to the limit and then limits, with a retry time', async () => {
    let limiter = createUpstashRateLimiter({ ...config, fetchImpl: async () => counts(5) });
    expect(await limiter.consume('k', 5, 3600)).toEqual({ status: 'allowed' });
    limiter = createUpstashRateLimiter({ ...config, fetchImpl: async () => counts(6, 1500) });
    expect(await limiter.consume('k', 5, 3600)).toEqual({ status: 'limited', retryAfterSeconds: 2 });
  });

  it('fails closed (never "allowed") on timeout, network error, HTTP error, command error or odd shape', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cases: (typeof fetch)[] = [
      hanging as typeof fetch,
      (async () => {
        throw new TypeError('fetch failed');
      }) as typeof fetch,
      async () => json({ error: 'Unauthorized' }, 401),
      async () => json({ error: 'ERR max request size exceeded' }),
      async () => json([{ result: null }, { error: 'ERR value is not an int' }, { result: 100 }]),
      async () => json([{ result: 1 }]),
      async () => json([{ result: 'OK' }, { result: '1' }, { result: 100 }]),
    ];
    for (const fetchImpl of cases) {
      const limiter = createUpstashRateLimiter({ ...config, timeoutMs: 50, fetchImpl });
      expect(await limiter.consume('k', 5, 60)).toEqual({ status: 'unavailable' });
    }
  });

  it('never logs the key or token', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const limiter = createUpstashRateLimiter({ ...config, fetchImpl: async () => json({}, 500) });
    await limiter.consume('fps:rl:v1:sign_in:email:deadbeef', 5, 60);
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/deadbeef|rest-token/);
  });
});

describe('development memory limiter', () => {
  it('counts per key per window', async () => {
    let now = 0;
    const limiter = createMemoryRateLimiter(() => now);
    for (let i = 0; i < 3; i++) expect((await limiter.consume('k', 3, 60)).status).toBe('allowed');
    expect(await limiter.consume('k', 3, 60)).toEqual({ status: 'limited', retryAfterSeconds: 60 });
    expect((await limiter.consume('other', 3, 60)).status).toBe('allowed');
    now = 60_000;
    expect((await limiter.consume('k', 3, 60)).status).toBe('allowed');
  });
});

describe('HMAC compatibility with the database gate', () => {
  it('uses plain HMAC-SHA-256 hex, as extensions.hmac(..., \'sha256\') in PostgreSQL', () => {
    // RFC 4231 test case 2.
    expect(createHmac('sha256', 'Jefe').update('what do ya want for nothing?').digest('hex')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });
});
