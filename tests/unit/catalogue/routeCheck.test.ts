import { beforeEach, describe, expect, it, vi } from 'vitest';

// checkCatalogueRoute() runs in proxy.ts before rendering, so it decides the
// HTTP status of catalogue detail pages. Real supabase-js; only fetch is faked.

vi.mock('next/headers', () => ({
  cookies: () => {
    throw new Error('the route check must not read cookies');
  },
}));

const { catalogueDetailTarget, checkCatalogueRoute, CATALOGUE_CHECK_TIMEOUT_MS } = await import('@/features/catalogue/routeCheck');

const KEY = 'sb_publishable_test';
let calls: { url: URL; headers: Headers }[];
let respond: (url: URL, init?: RequestInit) => Promise<Response>;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', KEY);
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  calls = [];
  respond = async (url) => Response.json(url.searchParams.get('slug') === 'eq.tas-templates' ? [{ slug: 'tas-templates' }] : []);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    calls.push({ url, headers: new Headers(init?.headers) });
    return respond(url, init);
  });
});

describe('catalogueDetailTarget', () => {
  it('matches exactly one slug segment under /resources or /services', () => {
    expect(catalogueDetailTarget('/resources/tas-templates')).toEqual({ area: 'resources', slug: 'tas-templates' });
    expect(catalogueDetailTarget('/services/tas-development/')).toEqual({ area: 'services', slug: 'tas-development' });
    for (const path of ['/resources', '/resources/', '/resources/a/b', '/servicesx/a', '/client/resources/a', '/']) {
      expect(catalogueDetailTarget(path)).toBeNull();
    }
  });
});

describe('checkCatalogueRoute', () => {
  it('ignores every other path without a query', async () => {
    for (const path of ['/', '/resources', '/services', '/resources/a/b', '/client', '/login']) {
      expect(await checkCatalogueRoute(path)).toBeNull();
    }
    expect(calls).toHaveLength(0);
  });

  it('reports a published record with one minimal, published-only, cookie-less query', async () => {
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('published');
    expect(calls).toHaveLength(1);
    const { url, headers } = calls[0];
    expect(url.pathname).toBe('/rest/v1/resources');
    expect(url.searchParams.get('select')).toBe('slug');
    expect(url.searchParams.get('slug')).toBe('eq.tas-templates');
    expect(url.searchParams.get('is_published')).toBe('eq.true');
    expect(url.searchParams.get('limit')).toBe('1');
    expect(headers.get('apikey')).toBe(KEY);
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`);
  });

  it('reports missing for an unknown or unpublished slug (both return no row)', async () => {
    expect(await checkCatalogueRoute('/services/no-such-service')).toBe('missing');
    expect(calls[0].url.pathname).toBe('/rest/v1/services');
  });

  it.each([
    ['/resources/Bad_Slug'],
    ['/resources/tas%2Ftemplates'],
    ['/resources/%E0%A4%A'],
    [`/resources/${'a'.repeat(201)}`],
    ['/resources/-leading-hyphen'],
  ])('reports missing for the impossible slug %s without a query', async (path) => {
    expect(await checkCatalogueRoute(path)).toBe('missing');
    expect(calls).toHaveLength(0);
  });

  it('is unknown, never missing, when Supabase is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('unknown');
    expect(calls).toHaveLength(0);
  });

  it('is unknown on an error response and logs the code only', async () => {
    respond = async () => Response.json({ code: 'PGRST000', message: 'connection to db at 10.0.0.5 failed', details: 'secret' }, { status: 500 });
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('unknown');
    expect(consoleError).toHaveBeenCalledWith('Catalogue resources route check failed', 'PGRST000');
    expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/10\.0\.0\.5|secret/);
  });

  it('is unknown after one attempt on a network failure (no retries in the proxy)', async () => {
    respond = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('unknown');
    expect(calls).toHaveLength(1);
  });

  it('gives up after the timeout and is unknown', async () => {
    respond = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new DOMException('aborted', 'AbortError')));
      });
    const started = Date.now();
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('unknown');
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(CATALOGUE_CHECK_TIMEOUT_MS - 50);
    expect(elapsed).toBeLessThan(CATALOGUE_CHECK_TIMEOUT_MS + 1500);
    expect(calls).toHaveLength(1);
  });

  it('is unknown when the response is not an array', async () => {
    respond = async () => Response.json({ unexpected: true });
    expect(await checkCatalogueRoute('/resources/tas-templates')).toBe('unknown');
  });
});
