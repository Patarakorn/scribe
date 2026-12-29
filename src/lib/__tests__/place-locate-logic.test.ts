// M11: one resolver. Both ways of finding where a saved place is (a save's own map, and the few
// places looked for before a question about what is near) go through `locateOnce`, so a place that
// is already located under another save is not asked for again.
import { describe, expect, it } from 'vitest';

import { locateOnce, type LocateStore, type WaitingPlace } from '@/lib/place-locate-logic';

type Row = WaitingPlace & { lat: number | null; lng: number | null; geocode_status: string; user_edited?: boolean; removed_at?: string | null };

const row = (id: string, merge_id: string, over: Partial<Row> = {}): Row => ({ id, merge_id, name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', address: null, lat: null, lng: null, geocode_status: 'pending', ...over });

/** The table, as the resolver sees it through the two questions it may ask of it. */
function table(rows: Row[], options: { failWrites?: boolean } = {}): LocateStore & { rows: Row[]; writes: number } {
  const store = {
    rows,
    writes: 0,
    async located(place: WaitingPlace) {
      return rows.filter((entry) => entry.merge_id === place.merge_id && entry.id !== place.id && !entry.removed_at);
    },
    async keep(place: WaitingPlace, patch: Partial<Row>, others: boolean) {
      store.writes += 1;
      if (options.failWrites) return false;
      for (const entry of rows) {
        const same = entry.id === place.id || (others && entry.merge_id === place.merge_id && entry.geocode_status === 'pending' && !entry.removed_at);
        if (same) Object.assign(entry, patch);
      }
      return true;
    },
  };
  return store;
}

const maps = (answer: { lat: number; lng: number; status: 'found' | 'approximate' } | null) => {
  const ask = Object.assign(async () => (ask.asked += 1, answer), { asked: 0 });
  return ask;
};

describe('finding where a place is, once', () => {
  it('takes the position its real place already has, without asking Maps', async () => {
    const rows = [row('a', 'steak', { lat: 13.7301, lng: 100.5812, geocode_status: 'found' }), row('b', 'steak')];
    const store = table(rows);
    const ask = maps({ lat: 1, lng: 1, status: 'found' });
    expect(await locateOnce(rows[1]!, store, ask)).toEqual({ found: { lat: 13.7301, lng: 100.5812, status: 'found' }, asked: false, saved: true });
    expect(ask.asked).toBe(0);
    expect(rows[1]).toMatchObject({ lat: 13.7301, lng: 100.5812, geocode_status: 'found' });
  });

  it('takes an approximate position the same way, and the one the person chose before any other', async () => {
    const rough = [row('a', 'steak', { lat: 13.72, lng: 100.57, geocode_status: 'approximate' }), row('b', 'steak')];
    expect((await locateOnce(rough[1]!, table(rough), maps(null))).found).toEqual({ lat: 13.72, lng: 100.57, status: 'approximate' });
    const moved = [row('a', 'steak', { lat: 13.73, lng: 100.58, geocode_status: 'found' }), row('c', 'steak', { lat: 13.74, lng: 100.59, geocode_status: 'found', user_edited: true }), row('b', 'steak')];
    expect((await locateOnce(moved[2]!, table(moved), maps(null))).found).toMatchObject({ lat: 13.74, lng: 100.59 });
  });

  it('asks Maps when its real place is nowhere yet, and gives the answer to every row waiting for it', async () => {
    const rows = [row('a', 'steak'), row('b', 'steak'), row('c', 'other'), row('d', 'steak', { geocode_status: 'not_found' })];
    const store = table(rows);
    const ask = maps({ lat: 13.7301, lng: 100.5812, status: 'found' });
    expect(await locateOnce(rows[0]!, store, ask)).toEqual({ found: { lat: 13.7301, lng: 100.5812, status: 'found' }, asked: true, saved: true });
    expect(rows.map((entry) => entry.geocode_status)).toEqual(['found', 'found', 'pending', 'not_found']);
    expect(rows[1]).toMatchObject({ lat: 13.7301, lng: 100.5812 });
    // The second row is then not asked for: Maps is asked once for the place.
    expect(await locateOnce(rows[1]!, store, ask)).toMatchObject({ asked: false });
    expect(ask.asked).toBe(1);
  });

  it('marks only the row asked for as not found when Maps has no answer', async () => {
    const rows = [row('a', 'steak'), row('b', 'steak')];
    const ask = maps(null);
    expect(await locateOnce(rows[0]!, table(rows), ask)).toEqual({ found: null, asked: true, saved: true });
    expect(rows.map((entry) => entry.geocode_status)).toEqual(['not_found', 'pending']);
  });

  it('does not take the position of a row that was removed or never found', async () => {
    const rows = [row('a', 'steak', { lat: 13.7, lng: 100.5, geocode_status: 'found', removed_at: '2026-12-29T00:00:00Z' }), row('n', 'steak', { geocode_status: 'not_found' }), row('b', 'steak')];
    const ask = maps({ lat: 13.73, lng: 100.58, status: 'approximate' });
    expect(await locateOnce(rows[2]!, table(rows), ask)).toMatchObject({ asked: true, found: { status: 'approximate' } });
  });

  it('says so when the answer could not be kept, and when Maps threw', async () => {
    const rows = [row('a', 'steak')];
    expect(await locateOnce(rows[0]!, table(rows, { failWrites: true }), maps({ lat: 1, lng: 2, status: 'found' }))).toMatchObject({ saved: false });
    const broken = async () => {
      throw new Error('no network');
    };
    expect(await locateOnce(rows[0]!, table(rows), broken)).toEqual({ found: null, asked: true, saved: true });
  });
});
