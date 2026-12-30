// M14 after its first review: the queue of "Add to this save" requests itself, with the server,
// the outbox and the phone's storage stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ADD_BUSY_MAX_MS, type Add } from '@/lib/adds-logic';

type Answer = { ok: true; data: unknown } | { ok: false; status: number | null; code?: string };
const sent: { action: string; id?: string; item_ids?: string[] }[] = [];
let answer: (request: { action: string; id?: string; item_ids?: string[] }) => Promise<Answer>;
vi.mock('@/lib/capture-api', () => ({
  callCapture: (request: { action: string; id?: string; item_ids?: string[] }) => {
    sent.push(request);
    return answer(request);
  },
}));
vi.mock('@/lib/connectivity', () => ({ isOnline: () => true }));
let inOutbox: { id: string; created: boolean; uploaded: boolean; confirmed: boolean }[] = [];
vi.mock('@/lib/outbox', () => ({ outbox: { entries: () => inOutbox } }));
vi.mock('@/lib/recorder/journal', () => ({ journals: { all: () => [] } }));
const stored = new Map<string, string>();
vi.mock('@/lib/storage', () => ({
  storage: { set: (key: string, value: string) => void stored.set(key, value), getString: (key: string) => stored.get(key) },
  storageKeys: { adds: (userId: string) => `adds:${userId}` },
}));

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const NOW = '2026-12-30T16:00:00.000Z';
const add = (n: number, over: Partial<Add> = {}): Add => ({ id: id(90 + n), into: id(1), itemIds: [id(n)], capturedAt: NOW, ...over });
const added = (request: { id?: string; item_ids?: string[] }): Answer => ({ ok: true, data: { id: id(1), combined: 'added', guide_id: id(1), added_ids: request.item_ids, released_ids: [] } });
const kept = (): Add[] => JSON.parse(stored.get(`adds:${USER}`) ?? '[]');
const settle = async () => {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
};

const events = { onAdded: vi.fn(), onRefused: vi.fn(), onUndone: vi.fn(), onUndoWaiting: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
  sent.length = 0;
  stored.clear();
  inOutbox = [];
  for (const spy of Object.values(events)) spy.mockClear();
});
afterEach(async () => {
  const { adds } = await import('@/lib/adds');
  adds.close();
  vi.useRealTimers();
});

describe('two things added to one save, one after the other', () => {
  it('are asked for one at a time: the second goes when the first has been answered', async () => {
    const { adds } = await import('@/lib/adds');
    const release: ((value: Answer) => void)[] = [];
    answer = () => new Promise((resolve) => release.push(resolve));
    adds.open(USER, events);
    adds.add(add(2));
    adds.add(add(3));
    adds.add(add(4, { into: id(9) }));
    adds.flush();
    await settle();
    // One for each save: the second request about the first save waits.
    expect(sent.map((request) => request.id)).toEqual([id(92), id(94)]);
    release[0](added(sent[0]));
    await settle();
    expect(sent.map((request) => request.id)).toEqual([id(92), id(94), id(93)]);
    release[2](added(sent[2]));
    release[1](added(sent[1]));
    await settle();
    expect(events.onAdded).toHaveBeenCalledTimes(3);
    expect(kept()).toEqual([]);
  });
});

describe('a save that keeps answering that it is being written', () => {
  it('is asked again for a while, and then the thing is given back and the person is told why', async () => {
    const { adds } = await import('@/lib/adds');
    answer = async (request) => (request.action === 'apart' ? { ok: true, data: { released: request.item_ids } } : { ok: false, status: 409, code: 'busy' });
    adds.open(USER, events);
    adds.add(add(2));
    adds.flush();
    await settle();
    expect(kept()[0].busySince).toBe(NOW);
    expect(events.onRefused).not.toHaveBeenCalled();

    // Still busy a little later: asked again, kept, nothing said.
    vi.setSystemTime(new Date(Date.parse(NOW) + 10 * 60_000));
    adds.flush();
    await settle();
    expect(kept()).toHaveLength(1);
    expect(sent.every((request) => request.action === 'combine')).toBe(true);

    // Past any time a save takes to write: the thing is made a save of its own, and that is said.
    vi.setSystemTime(new Date(Date.parse(NOW) + ADD_BUSY_MAX_MS + 60_000));
    adds.flush();
    await settle();
    expect(sent.at(-1)).toEqual({ action: 'apart', item_ids: [id(2)] });
    expect(events.onRefused).toHaveBeenCalledWith(expect.objectContaining({ id: id(92) }), 'busy', 1);
    expect(kept()).toEqual([]);
  });

  it('counts the wait across the app being closed', async () => {
    const { adds } = await import('@/lib/adds');
    stored.set(`adds:${USER}`, JSON.stringify([add(2, { busySince: NOW })]));
    answer = async (request) => (request.action === 'apart' ? { ok: true, data: { released: request.item_ids } } : { ok: false, status: 409, code: 'busy' });
    vi.setSystemTime(new Date(Date.parse(NOW) + ADD_BUSY_MAX_MS + 60_000));
    adds.open(USER, events);
    adds.flush();
    await settle();
    expect(events.onRefused).toHaveBeenCalledWith(expect.objectContaining({ id: id(92) }), 'busy', 1);
  });

  it('does not count a lost connection as busy', async () => {
    const { adds } = await import('@/lib/adds');
    answer = async () => ({ ok: false, status: null });
    adds.open(USER, events);
    adds.add(add(2));
    adds.flush();
    await settle();
    expect(kept()[0].busySince).toBeUndefined();
  });
});

describe('a file that was being made ready when the app was closed', () => {
  it('is not asked for after the restart, and is not counted in what was added', async () => {
    const { adds } = await import('@/lib/adds');
    // Two things were added; the photo (2) was sent, the PDF (3) was still being made ready.
    stored.set(`adds:${USER}`, JSON.stringify([add(2, { itemIds: [id(2), id(3)], preparing: [id(3)] })]));
    answer = async (request) => added(request);
    adds.open(USER, events);
    adds.flush();
    await settle();
    expect(sent).toEqual([expect.objectContaining({ action: 'combine', item_ids: [id(2)] })]);
    expect(events.onAdded.mock.calls[0][0].itemIds).toEqual([id(2)]);
  });

  it('with nothing else in its request is not asked for at all', async () => {
    const { adds } = await import('@/lib/adds');
    stored.set(`adds:${USER}`, JSON.stringify([add(3, { preparing: [id(3)] })]));
    answer = async (request) => added(request);
    adds.open(USER, events);
    adds.flush();
    await settle();
    expect(sent).toEqual([]);
    expect(kept()).toEqual([]);
    expect(events.onAdded).not.toHaveBeenCalled();
  });

  it('holds its request while it is being made ready in this session, and lets it go when it reaches the outbox', async () => {
    const { adds } = await import('@/lib/adds');
    answer = async (request) => added(request);
    adds.open(USER, events);
    adds.flush();
    adds.add(add(3), [id(3)]);
    expect(kept()[0].preparing).toEqual([id(3)]);
    adds.flush();
    await settle();
    expect(sent).toEqual([]);
    inOutbox = [{ id: id(3), created: true, uploaded: true, confirmed: true }];
    adds.prepared(id(3));
    adds.flush();
    await settle();
    expect(sent).toHaveLength(1);
  });
});
