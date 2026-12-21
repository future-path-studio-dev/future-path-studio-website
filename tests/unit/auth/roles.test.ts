import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, type FakeSupabase } from '../support/fakeSupabase';

// resolveRole() on its own. Admin access is granted only when public.is_admin()
// succeeds and returns exactly true; every other outcome is least privilege.
const { resolveRole } = await import('@/features/auth/roles');

let supabase: FakeSupabase;
let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  supabase = fakeSupabase();
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('resolveRole', () => {
  it('resolves admin when is_admin() returns true', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await resolveRole(supabase)).toBe('admin');
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('is_admin');
  });

  it('resolves client when is_admin() returns false', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('resolves client for a user with no profile row (is_admin() is false)', async () => {
    // is_admin() is EXISTS(...) over profiles, so a missing row gives false.
    supabase.rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('never grants admin when is_admin() returns null', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it.each([
    ['the string "true"', 'true'],
    ['the number 1', 1],
    ['the string "admin"', 'admin'],
    ['an array holding true', [true]],
    ['an object', { is_admin: true }],
    ['undefined', undefined],
  ])('never grants admin when is_admin() returns %s', async (_label, value) => {
    supabase.rpc.mockResolvedValueOnce({ data: value, error: null });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('never grants admin when is_admin() returns an error', async () => {
    supabase.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'permission denied for function is_admin', details: null, hint: null },
    });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('never grants admin when an error accompanies a true result', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: true, error: { code: 'PGRST000', message: 'unexpected' } });
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('never grants admin when the role check throws', async () => {
    supabase.rpc.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await resolveRole(supabase)).toBe('client');
  });

  it('logs only an error code, never the message or request details', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'secret detail token=abc' } });
    await resolveRole(supabase);
    expect(consoleError).toHaveBeenCalledWith('Admin role check failed', '42501');
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret detail');

    supabase.rpc.mockRejectedValueOnce(new Error('token=abc'));
    await resolveRole(supabase);
    expect(consoleError).toHaveBeenLastCalledWith('Admin role check failed', 'Error');
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('token=abc');
  });

  it('asks the database on every call instead of remembering an earlier answer', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: true, error: null }).mockResolvedValueOnce({ data: false, error: null });
    expect(await resolveRole(supabase)).toBe('admin');
    expect(await resolveRole(supabase)).toBe('client');
    expect(supabase.rpc).toHaveBeenCalledTimes(2);
  });
});
