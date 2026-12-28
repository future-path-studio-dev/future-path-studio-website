import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resources } from '@/features/resources/resources';
import { services } from '@/features/services/services';

// Public catalogue reads, run through the real supabase-js query builder.
// The network is a fake PostgREST (stubbed fetch) that applies the eq filters it
// receives to an in-memory table, so a missing is_published filter would leak
// the unpublished fixture rows. next/headers throws: the catalogue must never
// touch request cookies.

const order: string[] = [];
const connection = vi.hoisted(() => ({ impl: async () => {} }));

vi.mock('next/headers', () => ({
  cookies: () => {
    throw new Error('catalogue reads must never touch request cookies');
  },
}));
vi.mock('next/server', () => ({
  connection: () => {
    order.push('connection');
    return connection.impl();
  },
}));

const catalogue = await import('@/features/catalogue/public');

const SUPABASE_URL = 'https://catalogue-test.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_catalogue_test';

type Row = Record<string, unknown>;
type Request = { table: string; params: URLSearchParams; method: string; headers: Headers };

let tables: Record<string, Row[]>;
let requests: Request[];
let respond: ((request: Request) => Response | Promise<Response> | undefined) | null;
let consoleError: ReturnType<typeof vi.spyOn>;

let nextId = 1;
const uuid = () => `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`;

function serviceRows() {
  return services.map((s) => ({
    id: uuid(),
    slug: s.slug,
    title: s.name,
    description: s.summary,
    category: s.category,
    is_published: true,
    created_at: '2026-12-11T01:35:52.967441+00:00',
  }));
}

function resourceRows() {
  return resources.map((r) => ({
    id: uuid(),
    slug: r.slug,
    title: r.title,
    description: r.summary,
    category: r.category,
    resource_type: r.type,
    meta: r.meta,
    featured: r.featured,
    sections: r.sections ? JSON.parse(JSON.stringify(r.sections)) : null,
    preview_slot: r.previewSlot,
    is_published: true,
    created_at: '2026-12-11T01:35:52.967441+00:00',
  }));
}

const hiddenService = {
  id: uuid(),
  slug: 'hidden-service',
  title: 'Hidden service',
  description: 'Unpublished copy',
  category: 'compliance-quality',
  is_published: false,
};
const hiddenResource = {
  id: uuid(),
  slug: 'hidden-resource',
  title: 'Hidden resource',
  description: 'Unpublished copy',
  category: 'compliance',
  resource_type: 'toolkit',
  meta: 'Secret meta',
  featured: true,
  sections: [{ heading: 'Hidden', body: 'Hidden' }],
  preview_slot: false,
  is_published: false,
};

/** A minimal PostgREST: eq filters, select projection, single-object responses. */
function fakePostgrest(request: Request): Response {
  const rows = tables[request.table];
  if (!rows) return Response.json({ code: '42P01', message: 'relation does not exist' }, { status: 404 });
  let result = rows;
  for (const [key, value] of request.params) {
    if (key === 'select') continue;
    if (!value.startsWith('eq.')) return Response.json({ code: 'PGRST100', message: 'unsupported' }, { status: 400 });
    const expected = value.slice(3);
    result = result.filter((row) => String(row[key]) === expected);
  }
  const columns = (request.params.get('select') ?? '*').split(',').map((c) => c.trim());
  const projected = result.map((row) =>
    columns[0] === '*' ? row : Object.fromEntries(columns.map((c) => [c, row[c]])),
  );
  if ((request.headers.get('Accept') ?? '').includes('vnd.pgrst.object')) {
    if (projected.length !== 1) {
      return Response.json(
        { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `${projected.length} rows`, hint: null },
        { status: 406 },
      );
    }
    return Response.json(projected[0]);
  }
  return Response.json(projected);
}

beforeEach(() => {
  order.length = 0;
  connection.impl = async () => {};
  requests = [];
  respond = null;
  tables = { services: [...serviceRows(), hiddenService], resources: [...resourceRows(), hiddenResource] };
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', PUBLISHABLE_KEY);
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const prefix = '/rest/v1/';
    expect(url.origin + url.pathname.slice(0, prefix.length)).toBe(`${SUPABASE_URL}${prefix}`);
    const request: Request = {
      table: url.pathname.slice(prefix.length),
      params: url.searchParams,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
    };
    order.push(`fetch ${request.table}`);
    requests.push(request);
    return (await respond?.(request)) ?? fakePostgrest(request);
  });
});

/** Every request must be a GET restricted to published rows, with an explicit column list. */
function expectPublishedOnlyReads() {
  expect(requests.length).toBeGreaterThan(0);
  for (const request of requests) {
    expect(request.method).toBe('GET');
    expect(request.params.get('is_published')).toBe('eq.true');
    expect(request.params.get('select')).not.toContain('*');
    expect(request.headers.get('apikey')).toBe(PUBLISHABLE_KEY);
    // No user session: the only bearer token is the publishable key itself.
    expect(request.headers.get('Authorization') ?? `Bearer ${PUBLISHABLE_KEY}`).toBe(`Bearer ${PUBLISHABLE_KEY}`);
  }
}

describe('listPublishedServices', () => {
  it('returns the six published services in catalogue order, with static rich content', async () => {
    tables.services.reverse();
    const result = await catalogue.listPublishedServices();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.data.map((s) => s.slug)).toEqual(services.map((s) => s.slug));
    expect(result.data[0]).toEqual({
      slug: services[0].slug,
      name: services[0].name,
      summary: services[0].summary,
      category: services[0].category,
      icon: services[0].icon,
      detail: {
        introduction: services[0].introduction,
        audience: services[0].audience,
        inclusions: services[0].inclusions,
        benefits: services[0].benefits,
        outcome: services[0].outcome,
      },
    });
    expectPublishedOnlyReads();
    expect(requests[0].params.get('select')).toBe('id,slug,title,description,category');
  });

  it('never returns an unpublished service, and never exposes database ids', async () => {
    const result = await catalogue.listPublishedServices();
    const text = JSON.stringify(result);
    expect(text).not.toContain('hidden-service');
    expect(text).not.toContain('Unpublished copy');
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });

  it('uses database values over static ones, and places a database-only service last', async () => {
    tables.services[0].title = 'Renamed by admin';
    tables.services[0].category = 'capability-advisory';
    tables.services.push({ id: uuid(), slug: 'a-new-service', title: 'A new service', description: null, category: 'other', is_published: true, created_at: '' });
    const result = await catalogue.listPublishedServices();
    if (result.status !== 'ok') throw new Error(result.status);
    expect(result.data[0]).toMatchObject({ name: 'Renamed by admin', category: 'capability-advisory' });
    expect(result.data.at(-1)).toEqual({ slug: 'a-new-service', name: 'A new service', summary: '', category: null, icon: null, detail: null });
  });

  it('returns an empty list, not an error, when nothing is published (no static fallback)', async () => {
    tables.services = [hiddenService];
    expect(await catalogue.listPublishedServices()).toEqual({ status: 'ok', data: [] });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('returns only what the database returns (no static fallback for missing items)', async () => {
    tables.services = [tables.services[2]];
    const result = await catalogue.listPublishedServices();
    expect(result.status === 'ok' && result.data.map((s) => s.slug)).toEqual([services[2].slug]);
  });

  it('reports invalid stored data instead of a shortened list', async () => {
    tables.services[3].title = '';
    expect(await catalogue.listPublishedServices()).toEqual({ status: 'unavailable', reason: 'invalid_data' });
    expect(consoleError).toHaveBeenCalledWith('Catalogue services row invalid', 'invalid_title', services[3].slug);
  });
});

describe('listPublishedResources', () => {
  it('returns the seven published resources exactly as the static content, in catalogue order', async () => {
    tables.resources.reverse();
    const result = await catalogue.listPublishedResources();
    expect(result).toEqual({ status: 'ok', data: resources });
    expectPublishedOnlyReads();
    expect(requests[0].params.get('select')).toBe(
      'id,slug,title,description,category,resource_type,meta,featured,sections,preview_slot',
    );
  });

  it('never returns an unpublished (even featured) resource', async () => {
    const result = await catalogue.listPublishedResources();
    const text = JSON.stringify(result);
    expect(text).not.toContain('hidden-resource');
    expect(text).not.toContain('Secret meta');
    expect(result.status === 'ok' && result.data.filter((r) => r.featured).map((r) => r.slug)).toEqual([
      'compliance-starter-kits-for-new-rtos',
    ]);
  });

  it('shows no featured resource when the featured one is unpublished (not an error)', async () => {
    tables.resources[0].is_published = false;
    const result = await catalogue.listPublishedResources();
    expect(result.status).toBe('ok');
    expect(result.status === 'ok' && result.data.some((r) => r.featured)).toBe(false);
  });

  it.each([
    ['an unknown category', { category: 'marketing' }, 'invalid_category'],
    ['an unknown type', { resource_type: 'ebook' }, 'invalid_type'],
    ['malformed sections', { sections: [{ heading: 'H', body: 'B', extra: 1 }] }, 'invalid_sections'],
    ['a NULL featured flag', { featured: null }, 'invalid_featured'],
  ])('reports %s as invalid data, never as a complete list', async (_label, change, problem) => {
    Object.assign(tables.resources[5], change);
    expect(await catalogue.listPublishedResources()).toEqual({ status: 'unavailable', reason: 'invalid_data' });
    expect(consoleError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledWith('Catalogue resources row invalid', problem, resources[5].slug);
  });

  it('does not log an unsafe value as the slug of an invalid row', async () => {
    tables.resources[0].slug = '<script>alert(1)</script>';
    await catalogue.listPublishedResources();
    expect(consoleError).toHaveBeenCalledWith('Catalogue resources row invalid', 'invalid_slug', '(invalid slug)');
  });
});

describe('getPublishedService / getPublishedResource', () => {
  it('returns a published service by slug', async () => {
    const result = await catalogue.getPublishedService('tas-development');
    expect(result.status === 'ok' && result.data.name).toBe('Training & Assessment Strategy (TAS) Development');
    expectPublishedOnlyReads();
    expect(requests[0].params.get('slug')).toBe('eq.tas-development');
  });

  it('returns a published resource by slug, with parsed sections', async () => {
    const result = await catalogue.getPublishedResource('tae-tutor-support-program');
    expect(result).toEqual({ status: 'ok', data: resources.find((r) => r.slug === 'tae-tutor-support-program') });
    expectPublishedOnlyReads();
  });

  it('gives identical not_found results for missing and unpublished items', async () => {
    const missing = await catalogue.getPublishedResource('does-not-exist');
    const hidden = await catalogue.getPublishedResource('hidden-resource');
    expect(missing).toEqual({ status: 'not_found' });
    expect(hidden).toEqual(missing);
    expect(await catalogue.getPublishedService('hidden-service')).toEqual({ status: 'not_found' });
    expectPublishedOnlyReads();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each(['', 'UPPER', '../etc', 'a,b', 'slug.eq.x', 'x'.repeat(201)])(
    'answers not_found for the impossible slug %j without any query',
    async (slug) => {
      expect(await catalogue.getPublishedService(slug)).toEqual({ status: 'not_found' });
      expect(await catalogue.getPublishedResource(slug)).toEqual({ status: 'not_found' });
      expect(requests).toHaveLength(0);
    },
  );

  it('reports an invalid stored item as unavailable, not as a 404', async () => {
    tables.resources[1].resource_type = null;
    expect(await catalogue.getPublishedResource(resources[1].slug)).toEqual({ status: 'unavailable', reason: 'invalid_data' });
  });
});

describe('resolvePublishedServiceId / resolvePublishedResourceId', () => {
  it('resolves the id of a published item, reading the id column only', async () => {
    const service = tables.services.find((s) => s.slug === 'business-advisory')!;
    expect(await catalogue.resolvePublishedServiceId('business-advisory')).toEqual({ status: 'ok', data: service.id });
    const resource = tables.resources.find((r) => r.slug === 'tas-templates')!;
    expect(await catalogue.resolvePublishedResourceId('tas-templates')).toEqual({ status: 'ok', data: resource.id });
    expectPublishedOnlyReads();
    expect(requests.map((r) => r.params.get('select'))).toEqual(['id', 'id']);
  });

  it('never resolves an unpublished or missing item', async () => {
    expect(await catalogue.resolvePublishedServiceId('hidden-service')).toEqual({ status: 'not_found' });
    expect(await catalogue.resolvePublishedResourceId('hidden-resource')).toEqual({ status: 'not_found' });
    expect(await catalogue.resolvePublishedResourceId('missing')).toEqual({ status: 'not_found' });
  });

  it('resolves afresh on every call (an item unpublished between calls is no longer resolved)', async () => {
    expect((await catalogue.resolvePublishedServiceId('business-advisory')).status).toBe('ok');
    tables.services.find((s) => s.slug === 'business-advisory')!.is_published = false;
    expect(await catalogue.resolvePublishedServiceId('business-advisory')).toEqual({ status: 'not_found' });
    expect(requests).toHaveLength(2);
  });

  it('rejects a malformed stored id', async () => {
    tables.services[0].id = 'not-a-uuid';
    expect(await catalogue.resolvePublishedServiceId(services[0].slug)).toEqual({ status: 'unavailable', reason: 'invalid_data' });
  });
});

describe('failures', () => {
  const all = [
    ['listPublishedServices', () => catalogue.listPublishedServices()],
    ['listPublishedResources', () => catalogue.listPublishedResources()],
    ['getPublishedService', () => catalogue.getPublishedService('tas-development')],
    ['getPublishedResource', () => catalogue.getPublishedResource('tas-templates')],
    ['resolvePublishedServiceId', () => catalogue.resolvePublishedServiceId('tas-development')],
    ['resolvePublishedResourceId', () => catalogue.resolvePublishedResourceId('tas-templates')],
  ] as const;

  it.each(all)('%s: not_configured without Supabase settings, and no request', async (_name, call) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(await call()).toEqual({ status: 'unavailable', reason: 'not_configured' });
    expect(requests).toHaveLength(0);
  });

  it.each(all)('%s: not_configured with an insecure (http) remote URL', async (_name, call) => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://catalogue-test.supabase.co');
    expect(await call()).toEqual({ status: 'unavailable', reason: 'not_configured' });
  });

  it.each(all)('%s: query_failed on a database error, logging the code only', async (_name, call) => {
    respond = () =>
      Response.json(
        { code: '42501', message: 'permission denied for table secret_name', details: 'row 1: client@example.com', hint: null },
        { status: 401 },
      );
    expect(await call()).toEqual({ status: 'unavailable', reason: 'query_failed' });
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(consoleError.mock.calls);
    expect(logged).toContain('42501');
    expect(logged).not.toMatch(/secret_name|example\.com|permission denied/);
  });

  it.each(all)('%s: query_failed when the network keeps failing, after the SDK retries, logging no message', async (_name, call) => {
    // supabase-js retries idempotent reads after a network error 3 times
    // (1 s, 2 s, 4 s back-off). Fake timers skip the waits.
    vi.useFakeTimers();
    try {
      respond = () => {
        throw new TypeError('fetch failed: getaddrinfo ENOTFOUND secret.internal');
      };
      const pending = call();
      await vi.advanceTimersByTimeAsync(8_000);
      expect(await pending).toEqual({ status: 'unavailable', reason: 'query_failed' });
      expect(requests).toHaveLength(4);
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret.internal');
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers when a transient network error clears on retry', async () => {
    vi.useFakeTimers();
    try {
      let failures = 1;
      respond = () => {
        if (failures-- > 0) throw new TypeError('fetch failed');
        return undefined;
      };
      const pending = catalogue.listPublishedServices();
      await vi.advanceTimersByTimeAsync(2_000);
      const result = await pending;
      expect(result.status === 'ok' && result.data).toHaveLength(6);
      expect(requests).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(all)('%s: query_failed when the response is not JSON', async (_name, call) => {
    respond = () => new Response('<html>Bad gateway</html>', { status: 502 });
    expect(await call()).toEqual({ status: 'unavailable', reason: 'query_failed' });
  });

  it.each(all)('%s: waits for a request (connection()) before any query', async (_name, call) => {
    await call();
    expect(order[0]).toBe('connection');
    expect(order.indexOf('connection')).toBeLessThan(order.findIndex((entry) => entry.startsWith('fetch')));
  });

  it.each(all)('%s: does not query at all when connection() rejects (prerender)', async (_name, call) => {
    connection.impl = async () => {
      throw new Error('prerender bail-out');
    };
    await expect(call()).rejects.toThrow('prerender bail-out');
    expect(requests).toHaveLength(0);
  });
});
