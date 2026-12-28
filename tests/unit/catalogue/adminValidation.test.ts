import { describe, expect, it } from 'vitest';
import { validateResourceInput, validateServiceInput } from '@/features/catalogue/adminValidation';
import { mapResourceRow, mapServiceRow } from '@/features/catalogue/mapping';
import { resourceCategories, resourceTypes } from '@/features/resources/resources';
import { serviceCategories } from '@/features/services/services';

const ID = '00000000-0000-4000-8000-000000000001';
const service = { slug: 'rto-audit-prep', title: 'RTO audit preparation', description: 'Get audit ready.', category: 'compliance-quality', isPublished: true };
const resource = {
  slug: 'new-toolkit',
  title: 'New toolkit',
  description: 'Summary',
  category: 'compliance',
  resourceType: 'toolkit',
  meta: 'For new RTOs',
  sections: [{ heading: 'Inside', bullets: ['One', 'Two'] }],
  previewSlot: false,
  isPublished: true,
};

describe('validateServiceInput', () => {
  it('accepts a valid service, trims text and stores empty optionals as NULL', () => {
    expect(validateServiceInput({ ...service, title: '  RTO audit preparation ', description: '  ', category: '' })).toEqual({
      ok: true,
      value: { slug: 'rto-audit-prep', title: 'RTO audit preparation', description: null, category: null, is_published: true },
    });
  });

  it('rejects bad slugs, titles, categories, long descriptions and a missing publication choice', () => {
    const result = validateServiceInput({ slug: 'Bad Slug', title: '', description: 'x'.repeat(2001), category: 'nope' });
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual(['category', 'description', 'isPublished', 'slug', 'title']);
    expect(validateServiceInput({ ...service, slug: 'a'.repeat(161) }).ok).toBe(false);
    expect(validateServiceInput({ ...service, slug: 'double--hyphen' }).ok).toBe(false);
    expect(validateServiceInput({ ...service, title: 'x'.repeat(151) }).ok).toBe(false);
    expect(validateServiceInput({ ...service, isPublished: 'true' as unknown as boolean }).ok).toBe(false);
  });

  it('never writes columns other than the five service fields', () => {
    const result = validateServiceInput({ ...service, id: ID, created_at: 'x', featured: true } as never);
    expect(result.ok && Object.keys(result.value).sort()).toEqual(['category', 'description', 'is_published', 'slug', 'title']);
  });

  it('every accepted service is accepted by the public read mapping', () => {
    for (const category of [null, ...serviceCategories.map((c) => c.slug)]) {
      const v = validateServiceInput({ ...service, category });
      expect(v.ok).toBe(true);
      if (v.ok) expect(mapServiceRow({ id: ID, ...v.value }).ok).toBe(true);
    }
  });
});

describe('validateResourceInput', () => {
  it('accepts a valid resource', () => {
    const v = validateResourceInput(resource);
    expect(v.ok).toBe(true);
    expect(v.ok && v.value).toMatchObject({ resource_type: 'toolkit', preview_slot: false, sections: [{ heading: 'Inside', bullets: ['One', 'Two'] }] });
  });

  it('requires a known category and resource type, as the public site does', () => {
    const v = validateResourceInput({ ...resource, category: 'other', resourceType: '' });
    expect(!v.ok && Object.keys(v.errors).sort()).toEqual(['category', 'resourceType']);
  });

  it('rejects invalid sections JSON and over-long labels', () => {
    expect(validateResourceInput({ ...resource, sections: [{ heading: 'H' }] }).ok).toBe(false);
    expect(validateResourceInput({ ...resource, sections: [{ heading: 'H', body: 'b', bullets: ['x'] }] }).ok).toBe(false);
    expect(validateResourceInput({ ...resource, sections: Array.from({ length: 11 }, () => ({ heading: 'H', body: 'b' })) }).ok).toBe(false);
    expect(validateResourceInput({ ...resource, meta: 'x'.repeat(101) }).ok).toBe(false);
  });

  it('never writes featured, id or created_at (featured changes go through set_featured_resource)', () => {
    const v = validateResourceInput({ ...resource, featured: true, id: ID } as never);
    expect(v.ok && Object.keys(v.value)).not.toContain('featured');
    expect(v.ok && Object.keys(v.value)).not.toContain('id');
  });

  it('every accepted resource is accepted by the public read mapping (one bad row would hide the whole list)', () => {
    for (const category of resourceCategories.map((c) => c.slug)) {
      for (const resourceType of Object.keys(resourceTypes)) {
        for (const sections of [undefined, null, [{ heading: 'H', body: 'Body' }]]) {
          const v = validateResourceInput({ ...resource, category, resourceType, sections, meta: null, description: null });
          expect(v.ok).toBe(true);
          if (v.ok) expect(mapResourceRow({ id: ID, ...v.value, featured: false }).ok).toBe(true);
        }
      }
    }
  });
});
