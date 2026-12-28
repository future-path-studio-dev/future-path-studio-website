import { describe, expect, it } from 'vitest';
import { isCatalogueSlug, mapResourceRow, mapServiceRow, parseSections } from '@/features/catalogue/mapping';
import { RESOURCE_ORDER, SERVICE_ORDER, sortByCatalogueOrder } from '@/features/catalogue/order';
import { resources } from '@/features/resources/resources';
import { services } from '@/features/services/services';

// Row validation and mapping (docs/DATA_CONTRACT.md §4–5). Rows are untrusted
// input: anything outside the contract is rejected with a loggable code.

const ID = '4e000000-0000-0000-0000-000000000001';

const serviceRow = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  slug: 'rto-compliance-consulting',
  title: 'RTO Compliance Consulting',
  description: 'Database summary',
  category: 'compliance-quality',
  ...overrides,
});

const resourceRow = (overrides: Record<string, unknown> = {}) => ({
  id: ID,
  slug: 'tas-templates',
  title: 'TAS Templates',
  description: 'Database summary',
  category: 'tas-assessment',
  resource_type: 'template',
  meta: 'Contextualisable',
  featured: false,
  sections: null,
  preview_slot: false,
  ...overrides,
});

describe('parseSections', () => {
  it('accepts NULL as "no designed sections"', () => {
    expect(parseSections(null)).toBeNull();
  });

  it('accepts bullet and body sections', () => {
    const value = [
      { heading: 'Covers', bullets: ['One', 'Two'] },
      { heading: 'Who', body: 'Text' },
    ];
    expect(parseSections(value)).toEqual(value);
  });

  it('accepts every static resource section unchanged (the seed and hosted data use them)', () => {
    for (const resource of resources) {
      if (resource.sections) expect(parseSections(JSON.parse(JSON.stringify(resource.sections)))).toEqual(resource.sections);
    }
  });

  it('returns a copy, not the stored arrays', () => {
    const bullets = ['One'];
    const parsed = parseSections([{ heading: 'H', bullets }]);
    expect(parsed).not.toBe('invalid');
    expect((parsed as unknown as { bullets: string[] }[])[0].bullets).not.toBe(bullets);
  });

  it.each([
    ['undefined', undefined],
    ['an object instead of an array', { heading: 'H', body: 'B' }],
    ['a JSON string', '[{"heading":"H","body":"B"}]'],
    ['a number', 1],
    ['an empty array', []],
    ['eleven sections', Array.from({ length: 11 }, () => ({ heading: 'H', body: 'B' }))],
    ['a null section', [null]],
    ['an array section', [['H']]],
    ['a missing heading', [{ body: 'B' }]],
    ['an empty heading', [{ heading: '', body: 'B' }]],
    ['a blank heading', [{ heading: '   ', body: 'B' }]],
    ['a numeric heading', [{ heading: 3, body: 'B' }]],
    ['a heading over 150 characters', [{ heading: 'x'.repeat(151), body: 'B' }]],
    ['neither bullets nor body', [{ heading: 'H' }]],
    ['both bullets and body', [{ heading: 'H', body: 'B', bullets: ['x'] }]],
    ['an extra key', [{ heading: 'H', body: 'B', html: '<b>x</b>' }]],
    ['an empty body', [{ heading: 'H', body: '' }]],
    ['a body over 2000 characters', [{ heading: 'H', body: 'x'.repeat(2001) }]],
    ['bullets that are a string', [{ heading: 'H', bullets: 'x' }]],
    ['no bullets', [{ heading: 'H', bullets: [] }]],
    ['21 bullets', [{ heading: 'H', bullets: Array.from({ length: 21 }, () => 'x') }]],
    ['an empty bullet', [{ heading: 'H', bullets: ['ok', ''] }]],
    ['a non-string bullet', [{ heading: 'H', bullets: ['ok', 2] }]],
    ['a bullet over 300 characters', [{ heading: 'H', bullets: ['x'.repeat(301)] }]],
  ])('rejects %s', (_label, value) => {
    expect(parseSections(value)).toBe('invalid');
  });

  it('accepts the limits exactly', () => {
    expect(
      parseSections([
        { heading: 'x'.repeat(150), bullets: Array.from({ length: 20 }, () => 'y'.repeat(300)) },
        ...Array.from({ length: 9 }, () => ({ heading: 'H', body: 'z'.repeat(2000) })),
      ]),
    ).not.toBe('invalid');
  });
});

describe('mapServiceRow', () => {
  it('takes name, summary and category from the database and rich content from code', () => {
    const result = mapServiceRow(serviceRow({ title: 'Renamed in admin', description: 'New summary' }));
    const staticService = services[0];
    expect(result).toEqual({
      ok: true,
      value: {
        id: ID,
        service: {
          slug: 'rto-compliance-consulting',
          name: 'Renamed in admin',
          summary: 'New summary',
          category: 'compliance-quality',
          icon: staticService.icon,
          detail: {
            introduction: staticService.introduction,
            audience: staticService.audience,
            inclusions: staticService.inclusions,
            benefits: staticService.benefits,
            outcome: staticService.outcome,
          },
        },
      },
    });
  });

  it('uses the database category, not the static one', () => {
    const result = mapServiceRow(serviceRow({ category: 'capability-advisory' }));
    expect(result.ok && result.value.service.category).toBe('capability-advisory');
  });

  it('maps a database-only service without inventing content', () => {
    const result = mapServiceRow(serviceRow({ slug: 'new-db-service', title: 'New service', description: null }));
    expect(result.ok && result.value.service).toEqual({
      slug: 'new-db-service',
      name: 'New service',
      summary: '',
      category: 'compliance-quality',
      icon: null,
      detail: null,
    });
  });

  it.each([
    ['NULL', null],
    ['unknown', 'marketing'],
    ['a resource category', 'compliance'],
  ])('treats a %s category as valid but uncategorised', (_label, category) => {
    const result = mapServiceRow(serviceRow({ category }));
    expect(result.ok && result.value.service.category).toBeNull();
  });

  it.each([
    ['a non-object row', 'row', 'not_an_object'],
    ['a missing id', serviceRow({ id: undefined }), 'invalid_id'],
    ['a non-UUID id', serviceRow({ id: '1' }), 'invalid_id'],
    ['an uppercase slug', serviceRow({ slug: 'RTO' }), 'invalid_slug'],
    ['a slug with a slash', serviceRow({ slug: 'a/b' }), 'invalid_slug'],
    ['an empty title', serviceRow({ title: '' }), 'invalid_title'],
    ['a blank title', serviceRow({ title: '  ' }), 'invalid_title'],
    ['a NULL title', serviceRow({ title: null }), 'invalid_title'],
    ['a numeric description', serviceRow({ description: 5 }), 'invalid_description'],
    ['a numeric category', serviceRow({ category: 5 }), 'invalid_category'],
  ])('rejects %s', (_label, row, problem) => {
    expect(mapServiceRow(row)).toEqual({ ok: false, problem });
  });
});

describe('mapResourceRow', () => {
  it('maps every field to the existing frontend Resource type', () => {
    const sections = [{ heading: 'H', bullets: ['a'] }];
    const result = mapResourceRow(
      resourceRow({ featured: true, preview_slot: true, sections, meta: 'Meta', description: 'Summary' }),
    );
    expect(result).toEqual({
      ok: true,
      value: {
        id: ID,
        resource: {
          slug: 'tas-templates',
          title: 'TAS Templates',
          type: 'template',
          meta: 'Meta',
          category: 'tas-assessment',
          summary: 'Summary',
          featured: true,
          sections,
          previewSlot: true,
        },
      },
    });
  });

  it('maps NULL description and meta to empty strings', () => {
    const result = mapResourceRow(resourceRow({ description: null, meta: null }));
    expect(result.ok && [result.value.resource.summary, result.value.resource.meta]).toEqual(['', '']);
  });

  it('maps every static resource unchanged when the database holds the same values', () => {
    for (const resource of resources) {
      const result = mapResourceRow({
        id: ID,
        slug: resource.slug,
        title: resource.title,
        description: resource.summary,
        category: resource.category,
        resource_type: resource.type,
        meta: resource.meta,
        featured: resource.featured,
        sections: resource.sections ? JSON.parse(JSON.stringify(resource.sections)) : null,
        preview_slot: resource.previewSlot,
      });
      expect(result.ok && result.value.resource).toEqual(resource);
    }
  });

  it.each([
    ['a non-object row', null, 'not_an_object'],
    ['a non-UUID id', resourceRow({ id: 'abc' }), 'invalid_id'],
    ['an invalid slug', resourceRow({ slug: '-bad-' }), 'invalid_slug'],
    ['an empty title', resourceRow({ title: '' }), 'invalid_title'],
    ['a numeric description', resourceRow({ description: [] }), 'invalid_description'],
    ['an unknown category', resourceRow({ category: 'marketing' }), 'invalid_category'],
    ['a service category', resourceRow({ category: 'compliance-quality' }), 'invalid_category'],
    ['a NULL category', resourceRow({ category: null }), 'invalid_category'],
    ['an unknown type', resourceRow({ resource_type: 'ebook' }), 'invalid_type'],
    ['an uppercase type', resourceRow({ resource_type: 'TOOLKIT' }), 'invalid_type'],
    ['a NULL type', resourceRow({ resource_type: null }), 'invalid_type'],
    ['a numeric meta', resourceRow({ meta: 1 }), 'invalid_meta'],
    ['a NULL featured', resourceRow({ featured: null }), 'invalid_featured'],
    ['a string featured', resourceRow({ featured: 'true' }), 'invalid_featured'],
    ['a NULL preview_slot', resourceRow({ preview_slot: null }), 'invalid_preview_slot'],
    ['malformed sections', resourceRow({ sections: [{ heading: 'H' }] }), 'invalid_sections'],
    ['sections stored as a string', resourceRow({ sections: '[]' }), 'invalid_sections'],
  ])('rejects %s', (_label, row, problem) => {
    expect(mapResourceRow(row)).toEqual({ ok: false, problem });
  });
});

describe('isCatalogueSlug', () => {
  it.each(['a', 'tas-templates', 'x9-y8', 'a'.repeat(200)])('accepts %s', (slug) => {
    expect(isCatalogueSlug(slug)).toBe(true);
  });
  it.each(['', 'A', 'a--b', '-a', 'a-', 'a b', 'a_b', 'a/b', '../a', 'a%20b', 'a'.repeat(201), 5, null])(
    'rejects %s',
    (slug) => {
      expect(isCatalogueSlug(slug)).toBe(false);
    },
  );
});

describe('catalogue order', () => {
  it('keeps the current order of the six services and seven resources', () => {
    expect(SERVICE_ORDER).toEqual(services.map((s) => s.slug));
    expect(SERVICE_ORDER).toHaveLength(6);
    expect(RESOURCE_ORDER).toEqual(resources.map((r) => r.slug));
    expect(RESOURCE_ORDER).toHaveLength(7);
  });

  it('puts known items in catalogue order, then unknown items by title and slug', () => {
    const items = [
      { slug: 'zeta', title: 'beta' },
      { slug: RESOURCE_ORDER[3], title: 'z' },
      { slug: 'alpha', title: 'Beta' },
      { slug: 'gamma', title: 'Alpha' },
      { slug: RESOURCE_ORDER[0], title: 'z' },
    ];
    expect(sortByCatalogueOrder(items, RESOURCE_ORDER, (i) => i.title).map((i) => i.slug)).toEqual([
      RESOURCE_ORDER[0],
      RESOURCE_ORDER[3],
      'gamma',
      'alpha',
      'zeta',
    ]);
  });

  it('is deterministic whatever the input order, and does not modify the input', () => {
    const items = [
      { slug: 'b', title: 'Same' },
      { slug: 'a', title: 'same' },
      { slug: SERVICE_ORDER[1], title: 'x' },
    ];
    const copy = [...items];
    const first = sortByCatalogueOrder(items, SERVICE_ORDER, (i) => i.title);
    const second = sortByCatalogueOrder([...items].reverse(), SERVICE_ORDER, (i) => i.title);
    expect(first).toEqual(second);
    expect(first.map((i) => i.slug)).toEqual([SERVICE_ORDER[1], 'a', 'b']);
    expect(items).toEqual(copy);
  });
});
