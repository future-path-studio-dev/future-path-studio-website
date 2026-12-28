import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authError, confirmedUser, fakeSupabase, RedirectSignal } from '../support/fakeSupabase';

type QueryResult = { data?: unknown; error?: unknown };
type Calls = [string, string, ...unknown[]][];

const state = vi.hoisted(() => ({
  client: null as unknown,
  results: {} as Record<string, QueryResult>,
  calls: [] as Calls[],
}));

const revalidatePath = vi.hoisted(() => vi.fn());

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => state.client,
}));

vi.mock('next/server', () => ({ connection: async () => {} }));

vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new RedirectSignal(url);
  },
  usePathname: () => '/client',
}));

vi.mock('next/cache', () => ({ revalidatePath }));

const { updateProfile } = await import('@/features/client/updateProfile');
const { saveResource, removeSavedResource } = await import('@/features/client/savedResources');

function builder(table: string, result: QueryResult, calls: Calls) {
  const record = (method: string, args: unknown[]) => calls.push([table, method, ...args]);
  const b = {
    select: (...args: unknown[]) => {
      record('select', args);
      return b;
    },
    update: (...args: unknown[]) => {
      record('update', args);
      return b;
    },
    insert: (...args: unknown[]) => {
      record('insert', args);
      return b;
    },
    delete: (...args: unknown[]) => {
      record('delete', args);
      return b;
    },
    eq: (...args: unknown[]) => {
      record('eq', args);
      return b;
    },
    order: (...args: unknown[]) => {
      record('order', args);
      return b;
    },
    maybeSingle: () => {
      record('maybeSingle', []);
      return Promise.resolve(result);
    },
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  return b;
}

function makeClient() {
  const authClient = fakeSupabase();
  return {
    ...authClient,
    from: (table: string) => {
      const calls: Calls = [];
      state.calls.push(calls);
      return builder(table, state.results[table] ?? { data: [], error: null }, calls);
    },
  };
}

function editForm(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  state.calls = [];
  state.results = {
    profiles: { data: [{ id: confirmedUser.id }], error: null },
    resources: { data: { id: '55555555-5555-5555-5555-555555555555' }, error: null },
    saved_resources: { data: [{ id: 'saved-row' }], error: null },
  };
  state.client = makeClient();
  revalidatePath.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('updateProfile server action (W5-U3)', () => {
  const validForm = () =>
    editForm({
      firstName: '  Utsab ',
      lastName: ' Ghimire  ',
      organisation: '  Example Institute ',
      email: 'spoof@example.com',
      role: 'admin',
      id: 'other-user',
    });

  it('updates only first_name, last_name and organisation for the verified user', async () => {
    const result = await updateProfile({ status: 'idle' }, validForm());

    expect(result).toEqual({
      status: 'saved',
      values: { firstName: 'Utsab', lastName: 'Ghimire', organisation: 'Example Institute' },
    });
    expect(state.calls[0]).toContainEqual([
      'profiles',
      'update',
      { first_name: 'Utsab', last_name: 'Ghimire', organisation: 'Example Institute' },
    ]);
    expect(state.calls[0]).toContainEqual(['profiles', 'eq', 'id', confirmedUser.id]);
    expect(state.calls[0]).toContainEqual(['profiles', 'select', 'id']);
    expect(revalidatePath).toHaveBeenCalledWith('/client/profile');
  });

  it('stores an empty organisation as NULL', async () => {
    const result = await updateProfile(
      { status: 'idle' },
      editForm({ firstName: 'Utsab', lastName: 'Ghimire', organisation: '   ' }),
    );

    expect(result.status).toBe('saved');
    expect(state.calls[0]).toContainEqual([
      'profiles',
      'update',
      { first_name: 'Utsab', last_name: 'Ghimire', organisation: null },
    ]);
  });

  it('rejects invalid input before any database write', async () => {
    const result = await updateProfile({ status: 'idle' }, editForm({ firstName: ' ', lastName: '', organisation: '' }));

    expect(result).toEqual({
      status: 'invalid',
      errors: { firstName: 'First name is required.', lastName: 'Last name is required.' },
      values: { firstName: ' ', lastName: '', organisation: '' },
    });
    expect(state.calls).toHaveLength(0);
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('reports an error and does not revalidate when zero rows are updated', async () => {
    state.results.profiles = { data: [], error: null };

    const result = await updateProfile({ status: 'idle' }, validForm());

    expect(result.status).toBe('error');
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('profile update failed', 'zero_rows');
  });

  it('logs only the error code and never the submitted personal details', async () => {
    state.results.profiles = {
      error: { code: '23514', message: 'value too long for utsab@example.com' },
    };

    const result = await updateProfile({ status: 'idle' }, validForm());

    expect(result.status).toBe('error');
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('profile update failed', '23514');
    expect(JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)).not.toContain('utsab@example.com');
    expect(JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)).not.toContain('Example Institute');
  });

  it('denies guests before reading or validating form data', async () => {
    const client = makeClient();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    state.client = client;

    await expect(updateProfile({ status: 'idle' }, editForm({ firstName: '', lastName: '' }))).rejects.toThrow(
      new RedirectSignal('/login'),
    );
    expect(state.calls).toHaveLength(0);
  });
});

describe('saveResource server action (W5-U3)', () => {
  const slug = 'tas-templates';

  it('resolves a published resource and inserts only its id', async () => {
    const result = await saveResource({ resourceSlug: slug });

    expect(result).toEqual({ status: 'saved' });
    const flat = state.calls.flat();
    expect(flat).toContainEqual(['resources', 'select', 'id']);
    expect(flat).toContainEqual(['resources', 'eq', 'slug', slug]);
    expect(flat).toContainEqual(['resources', 'eq', 'is_published', true]);
    expect(flat).toContainEqual(['saved_resources', 'insert', { resource_id: '55555555-5555-5555-5555-555555555555' }]);
    expect(flat.some(([, method, ...args]) => method === 'insert' && JSON.stringify(args).includes('user_id'))).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith('/client/saved-resources');
  });

  it('treats a duplicate save as already saved (23505)', async () => {
    state.results.saved_resources = { error: { code: '23505' } };

    await expect(saveResource({ resourceSlug: slug })).resolves.toEqual({ status: 'already_saved' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('rejects an unpublished or unknown resource without inserting', async () => {
    state.results.resources = { data: null, error: null };

    await expect(saveResource({ resourceSlug: 'not-published' })).resolves.toEqual({ status: 'not_found' });
    const flat = state.calls.flat();
    expect(flat.some(([table]) => table === 'saved_resources')).toBe(false);
  });

  it('does not query for a malformed slug', async () => {
    await expect(saveResource({ resourceSlug: '../etc/passwd' })).resolves.toEqual({ status: 'not_found' });
    expect(state.calls).toHaveLength(0);
  });

  it('returns unauthenticated for guests and logs no data', async () => {
    const client = makeClient();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    state.client = client;

    await expect(saveResource({ resourceSlug: slug })).resolves.toEqual({ status: 'unauthenticated' });
    expect(state.calls).toHaveLength(0);
  });

  it('treats a permission error (42501) on insert as signed out', async () => {
    state.results.saved_resources = { error: { code: '42501' } };

    await expect(saveResource({ resourceSlug: slug })).resolves.toEqual({ status: 'unauthenticated' });
  });

  it('reports database errors without claiming success', async () => {
    state.results.saved_resources = { error: { code: '08006', message: 'connection failed for utsab@example.com' } };

    await expect(saveResource({ resourceSlug: slug })).resolves.toEqual({ status: 'error' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('saved resource insert failed', '08006');
    expect(JSON.stringify((console.error as ReturnType<typeof vi.fn>).mock.calls)).not.toContain('utsab@example.com');
  });
});

describe('removeSavedResource server action (W5-U3)', () => {
  const savedId = '11111111-2222-3333-4444-555555555555';

  it('deletes by saved-row id and revalidates after success', async () => {
    await expect(removeSavedResource(savedId)).resolves.toEqual({ status: 'removed' });
    const flat = state.calls.flat();
    expect(flat).toContainEqual(['saved_resources', 'delete']);
    expect(flat).toContainEqual(['saved_resources', 'eq', 'id', savedId]);
    expect(flat).toContainEqual(['saved_resources', 'select', 'id']);
    expect(flat.some(([, method, ...args]) => method === 'eq' && args[0] !== 'id')).toBe(false);
    expect(revalidatePath).toHaveBeenCalledWith('/client/saved-resources');
  });

  it('reports not_found and does not revalidate when no row was deleted', async () => {
    state.results.saved_resources = { data: [], error: null };

    await expect(removeSavedResource(savedId)).resolves.toEqual({ status: 'not_found' });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('rejects an invalid saved id without querying', async () => {
    await expect(removeSavedResource('../../etc/passwd')).resolves.toEqual({ status: 'not_found' });
    expect(state.calls).toHaveLength(0);
  });

  it('returns unauthenticated for guests', async () => {
    const client = makeClient();
    client.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: authError('session_not_found', 403) });
    state.client = client;

    await expect(removeSavedResource(savedId)).resolves.toEqual({ status: 'unauthenticated' });
    expect(state.calls).toHaveLength(0);
  });

  it('reports database errors without claiming success', async () => {
    state.results.saved_resources = { error: { code: '08006' } };

    await expect(removeSavedResource(savedId)).resolves.toEqual({ status: 'error' });
    expect(revalidatePath).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith('saved resource delete failed', '08006');
  });
});
