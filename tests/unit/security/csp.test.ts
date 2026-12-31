import { describe, expect, it, vi } from 'vitest';

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value as string);
  const config = await import('../../../next.config');
  return { csp: config.contentSecurityPolicy, headers: config.securityHeaders, nextConfig: config.default };
}
const TURNSTILE = 'https://challenges.cloudflare.com';
const directives = (csp: string) => Object.fromEntries(csp.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1).join(' ')]));

describe('Content-Security-Policy', () => {
  it('production: no eval, no other origins, no plugins, no framing, self-only forms and connections', async () => {
    const { csp, headers } = await load({ NODE_ENV: 'production', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '', VERCEL: '' });
    const d = directives(csp);
    expect(d['default-src']).toBe("'self'");
    expect(d['script-src']).toBe("'self' 'unsafe-inline'");
    expect(d['connect-src']).toBe("'self'");
    expect(d['frame-src']).toBe("'none'");
    expect(d['object-src']).toBe("'none'");
    expect(d['base-uri']).toBe("'self'");
    expect(d['form-action']).toBe("'self'");
    expect(d['frame-ancestors']).toBe("'none'");
    expect(csp).not.toMatch(/unsafe-eval|\*|https?:/);
    expect(csp).not.toContain('upgrade-insecure-requests');
    expect(headers.filter((h) => h.key === 'Content-Security-Policy')).toEqual([{ key: 'Content-Security-Policy', value: csp }]);
  });

  it('development adds unsafe-eval (React debugging) and nothing else', async () => {
    const { csp } = await load({ NODE_ENV: 'development', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '', VERCEL: '' });
    expect(directives(csp)['script-src']).toBe("'self' 'unsafe-inline' 'unsafe-eval'");
  });

  it('allows the Turnstile origin for scripts and frames only when a site key is configured', async () => {
    const { csp } = await load({ NODE_ENV: 'production', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '1x00000000000000000000AA', VERCEL: '' });
    const d = directives(csp);
    expect(d['script-src']).toBe("'self' 'unsafe-inline' https://challenges.cloudflare.com");
    expect(d['frame-src']).toBe('https://challenges.cloudflare.com');
    expect(d['connect-src']).toBe("'self'");
  });

  it('a hosted production build with Turnstile opens exactly two directives and never allows eval', async () => {
    const { csp } = await load({ NODE_ENV: 'production', NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'any-site-key', VERCEL: '1' });
    const names = csp.split('; ').map((d) => d.split(' ')[0]);
    expect(new Set(names).size).toBe(names.length); // browsers ignore a repeated directive
    expect(csp.split('; ').filter((d) => d.includes(TURNSTILE)).map((d) => d.split(' ')[0])).toEqual(['script-src', 'frame-src']);
    expect(csp.replaceAll(TURNSTILE, '')).not.toMatch(/https?:|\*/);
    expect(csp).not.toContain('unsafe-eval');
  });

  it('is sent on every route, together with the other security headers, each exactly once', async () => {
    const { csp, nextConfig } = await load({ NODE_ENV: 'production', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '', VERCEL: '' });
    expect(await nextConfig.headers?.()).toEqual([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
        ],
      },
    ]);
  });

  it('upgrades insecure requests only on Vercel', async () => {
    const { csp } = await load({ NODE_ENV: 'production', NEXT_PUBLIC_TURNSTILE_SITE_KEY: '', VERCEL: '1' });
    expect(csp.endsWith('upgrade-insecure-requests')).toBe(true);
  });
});
