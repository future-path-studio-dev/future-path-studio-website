import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSupabaseConfig } from '@/lib/supabase/config';

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
});

describe('getSupabaseConfig', () => {
  it('returns the URL and publishable key when both are set', () => {
    expect(getSupabaseConfig()).toEqual({ url: 'https://example.supabase.co', publishableKey: 'sb_publishable_test' });
  });

  it('returns null when the URL or key is missing', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    expect(getSupabaseConfig()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', '   ');
    expect(getSupabaseConfig()).toBeNull();
  });

  it('rejects malformed or insecure URLs (local Supabase CLI is allowed)', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'not a url');
    expect(getSupabaseConfig()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://example.supabase.co');
    expect(getSupabaseConfig()).toBeNull();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    expect(getSupabaseConfig()?.url).toBe('http://127.0.0.1:54321');
  });
});
