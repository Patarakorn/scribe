// M14 after its first review: the things that remove a save, not only the rule they share.
// Delete in a save's menu takes the save's pages along and Undo brings them back; a removal
// that takes the recording only (Undo on its card, a recording too short to keep) has what was
// attached to it given back.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { table: string; op: string; args: unknown[] };
const calls: Call[] = [];
const answers: Record<string, { data: unknown; error: unknown }> = {};

vi.mock('@/lib/supabase', () => {
  const builder = (table: string) => {
    let first = 'select';
    const chain: Record<string, unknown> = {};
    for (const op of ['select', 'update', 'in', 'eq', 'gte', 'order']) {
      chain[op] = (...args: unknown[]) => {
        if (op === 'update') first = 'update';
        calls.push({ table, op, args });
        return chain;
      };
    }
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(answers[`${table}:${first}`] ?? { data: [], error: null }).then(resolve);
    return chain;
  };
  return { supabase: { from: (table: string) => builder(table) } };
});
const removeSaves = vi.fn(async (_userId: string, _ids: readonly string[]) => true);
vi.mock('@/lib/library', () => ({
  changeLibrary: vi.fn(),
  fileItem: vi.fn(),
  onMoved: vi.fn(),
  readLibrary: () => ({ areas: [], items: [], links: [] }),
  refetchLibrary: vi.fn(),
  removeSaves: (userId: string, ids: readonly string[]) => removeSaves(userId, ids),
  saveContext: vi.fn(),
  saveKey: (id: string) => ['save', id],
}));
const callCapture = vi.fn(async (request: { action: string; item_ids?: string[] }) => ({ ok: true as const, data: { released: request.item_ids ?? [] } }));
vi.mock('@/lib/capture-api', () => ({ callCapture: (request: { action: string; item_ids?: string[] }) => callCapture(request) }));
vi.mock('@/lib/query', () => ({ queryClient: { getQueryData: vi.fn(), setQueryData: vi.fn(), invalidateQueries: vi.fn() } }));
vi.mock('@/lib/profile', () => ({ deleteAudioFiles: vi.fn() }));
vi.mock('@/lib/reminder-areas', () => ({ inheritAreas: vi.fn() }));
vi.mock('expo-crypto', () => ({ randomUUID: () => '00000000-0000-4000-8000-000000000000' }));
vi.mock('@tanstack/react-query', () => ({ useQuery: vi.fn() }));

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const SAVE = id(1);
const listed = (...children: string[]) => ({ data: children.map((child_item_id) => ({ child_item_id })), error: null });

beforeEach(() => {
  calls.length = 0;
  for (const key of Object.keys(answers)) delete answers[key];
  removeSaves.mockClear();
  callCapture.mockClear();
});

describe('Delete in a save’s menu', () => {
  it('removes the save and every page it lists, in one go', async () => {
    const { deleteSave } = await import('@/lib/save');
    answers['item_relations:select'] = listed(id(2), id(3));
    const result = await deleteSave(USER, SAVE);
    expect(result.ok).toBe(true);
    expect(removeSaves).toHaveBeenCalledTimes(1);
    expect(removeSaves).toHaveBeenCalledWith(USER, [SAVE, id(2), id(3)]);
    // It asked for the rows that list pages of this save, and no others.
    const asked = calls.filter((call) => call.table === 'item_relations' && call.op === 'eq').map((call) => call.args);
    expect(asked).toEqual([['parent_item_id', SAVE], ['kind', 'combined'], ['status', 'accepted'], ['in_guide', true]]);
  });

  it('brings every one of them back on Undo', async () => {
    const { deleteSave } = await import('@/lib/save');
    answers['item_relations:select'] = listed(id(2), id(3));
    const result = await deleteSave(USER, SAVE);
    calls.length = 0;
    expect(await result.undo()).toBe(true);
    const restored = calls.filter((call) => call.table === 'items');
    expect(restored.find((call) => call.op === 'update')!.args).toEqual([{ deleted_at: null }]);
    expect(restored.find((call) => call.op === 'in')!.args).toEqual(['id', [SAVE, id(2), id(3)]]);
  });

  it('deletes nothing when it cannot read what the save is made of', async () => {
    const { deleteSave } = await import('@/lib/save');
    answers['item_relations:select'] = { data: null, error: { message: 'offline' } };
    expect((await deleteSave(USER, SAVE)).ok).toBe(false);
    expect(removeSaves).not.toHaveBeenCalled();
  });
});

describe('a recording removed without what was attached to it', () => {
  it('has each thing given back as a save of its own, and says how many', async () => {
    const { pages } = await import('@/lib/pages');
    answers['item_relations:select'] = listed(id(2), id(3));
    const told = vi.fn();
    pages.listen(told);
    expect(await pages.release([SAVE], { tell: true })).toBe(2);
    expect(callCapture).toHaveBeenCalledWith({ action: 'apart', item_ids: [id(2), id(3)] });
    expect(told).toHaveBeenCalledWith(2);
    pages.listen(null);
  });

  it('asks for nothing when the pages went with it, or it had none', async () => {
    const { pages } = await import('@/lib/pages');
    answers['item_relations:select'] = listed(id(2), id(3));
    expect(await pages.release([SAVE, id(2), id(3)])).toBe(0);
    answers['item_relations:select'] = listed();
    expect(await pages.release([SAVE])).toBe(0);
    expect(callCapture).not.toHaveBeenCalled();
  });

  it('says nothing by itself when a screen is answering for the removal, and nothing when the request failed', async () => {
    const { pages } = await import('@/lib/pages');
    answers['item_relations:select'] = listed(id(2));
    const told = vi.fn();
    pages.listen(told);
    expect(await pages.release([SAVE])).toBe(1);
    callCapture.mockResolvedValueOnce({ ok: false, status: null } as never);
    expect(await pages.release([SAVE], { tell: true })).toBe(0);
    expect(told).not.toHaveBeenCalled();
    pages.listen(null);
  });
});
