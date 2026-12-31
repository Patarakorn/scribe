import { describe, expect, it } from 'vitest';

import {
  EMPTY_LIBRARY,
  applyChange,
  areaCards,
  areaRows,
  countLabel,
  putItem,
  removeArea,
  removeItems,
  rowKind,
  rowMeta,
  setItemAreas,
  type AreaRow,
  type ItemRow,
  type Library,
} from '@/lib/library-logic';

const TZ = 'America/New_York';
const NOW = new Date('2026-12-24T20:00:00.000Z');

const area = (id: string, over: Partial<AreaRow> = {}): AreaRow => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  emoji: '🎈',
  cover_style: 'painting',
  cover_path: null,
  cover_status: 'none',
  cover_focus: null,
  cover_alternates: [],
  created_by: 'user',
  sort: 0,
  created_at: '2026-12-01T00:00:00.000Z',
  ...over,
});
const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  type: 'screenshot',
  status: 'queued',
  error: null,
  duration_seconds: null,
  title: null,
  dek: null,
  view: null,
  thumb_path: null,
  original_path: null,
  original_mime: null,
  hidden_in_areas: false,
  rewriting: false,
  original_name: `${id}.png`,
  source_url: null,
  import_batch_id: null,
  captured_at: '2026-12-24T15:00:00.000Z',
  ...over,
});

const library: Library = {
  areas: [area('school', { sort: 1 }), area('fun', { sort: 2 })],
  items: [item('a', { status: 'ready', title: 'Trivia night', captured_at: '2026-12-20T15:00:00.000Z' }), item('b'), item('c', { status: 'failed' })],
  links: [
    { item_id: 'a', area_id: 'fun' },
    { item_id: 'b', area_id: 'fun' },
    { item_id: 'c', area_id: 'school' },
  ],
};

describe('rows', () => {
  it('a save is Reading… until it is ready or has failed', () => {
    for (const status of ['queued', 'extracting', 'understanding', 'embedding'] as const) expect(rowKind(item('x', { status }), false)).toBe('reading');
    expect(rowKind(item('x', { status: 'ready' }), false)).toBe('ready');
    expect(rowKind(item('x', { status: 'failed' }), false)).toBe('failed');
  });

  it('a capture still on the phone is waiting, whatever else is known', () => {
    expect(rowKind(item('x'), true)).toBe('queued');
  });

  it('the caption: just now while reading, then Today or the date', () => {
    expect(rowMeta(item('x'), 'reading', NOW, TZ)).toBe('Screenshot · just now');
    expect(rowMeta(item('x', { status: 'ready' }), 'ready', NOW, TZ)).toBe('Screenshot · Today');
    expect(rowMeta(item('x', { type: 'note', captured_at: '2026-12-18T15:00:00.000Z' }), 'ready', NOW, TZ)).toBe('Note · Dec 18');
  });

  it('today is the person’s own day, not the server’s', () => {
    // 03:00 UTC on the 25th is still the evening of the 24th in New York.
    expect(rowMeta(item('x', { captured_at: '2026-12-25T03:00:00.000Z' }), 'ready', new Date('2026-12-25T04:00:00.000Z'), TZ)).toBe('Screenshot · Today');
  });
});

describe('an Area’s list', () => {
  it('has its own saves, newest first', () => {
    expect(areaRows(library, 'fun', []).map((row) => row.item.id)).toEqual(['b', 'a']);
    expect(areaRows(library, 'school', []).map((row) => [row.item.id, row.kind])).toEqual([['c', 'failed']]);
  });

  it('shows captures that are still on the phone, in the Area that was picked for them', () => {
    const waiting = { ...item('w', { captured_at: '2026-12-24T16:00:00.000Z' }), areaIds: ['fun'] };
    expect(areaRows(library, 'fun', [waiting]).map((row) => [row.item.id, row.kind])).toEqual([
      ['w', 'queued'],
      ['b', 'reading'],
      ['a', 'ready'],
    ]);
    expect(areaRows(library, 'school', [waiting]).map((row) => row.item.id)).toEqual(['c']);
  });

  it('a waiting capture that the server already knows is listed once, as waiting', () => {
    const waiting = { ...item('b'), areaIds: ['fun'] };
    expect(areaRows(library, 'fun', [waiting]).map((row) => [row.item.id, row.kind])).toEqual([
      ['b', 'queued'],
      ['a', 'ready'],
    ]);
  });
});

describe('the Areas grid', () => {
  it('lists Areas in their order with their counts', () => {
    expect(areaCards(library, []).map((card) => [card.area.id, card.count, card.countLabel])).toEqual([
      ['school', 1, '1 save'],
      ['fun', 2, '2 saves'],
    ]);
  });

  it('counts captures waiting on the phone too', () => {
    const waiting = { ...item('w'), areaIds: ['school'] };
    expect(areaCards(library, [waiting])[0].count).toBe(2);
  });

  it('count wording', () => {
    expect(countLabel(0)).toBe('0 saves');
    expect(countLabel(1)).toBe('1 save');
    expect(countLabel(12)).toBe('12 saves');
  });

  it('an Area with no cover says why', () => {
    const notes = Object.fromEntries(areaCards({ ...library, areas: [...library.areas, area('empty', { sort: 3 })] }, []).map((card) => [card.area.id, card.coverNote]));
    expect(notes.empty).toBe('Cover comes with the first save');
    expect(notes.fun).toBe('');
  });
});

describe('changing the library on the phone', () => {
  it('adds a new save, or replaces the one with the same id', () => {
    expect(putItem(library, item('d')).items.map((row) => row.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(putItem(library, item('b', { status: 'ready' })).items.find((row) => row.id === 'b')!.status).toBe('ready');
    expect(putItem(library, item('b', { status: 'ready' })).items).toHaveLength(3);
  });

  it('moves a save between Areas', () => {
    const moved = setItemAreas(library, 'b', ['school']);
    expect(moved.links.filter((link) => link.item_id === 'b')).toEqual([{ item_id: 'b', area_id: 'school' }]);
    expect(moved.links).toHaveLength(3);
  });

  it('removes saves with their links', () => {
    const next = removeItems(library, ['a', 'b']);
    expect(next.items.map((row) => row.id)).toEqual(['c']);
    expect(next.links).toEqual([{ item_id: 'c', area_id: 'school' }]);
  });

  it('removes an Area with its links', () => {
    const next = removeArea(library, 'fun');
    expect(next.areas.map((row) => row.id)).toEqual(['school']);
    expect(next.links).toEqual([{ item_id: 'c', area_id: 'school' }]);
  });
});

describe('live changes from the server', () => {
  it('a new save appears', () => {
    const next = applyChange(library, { table: 'items', eventType: 'INSERT', new: item('d'), old: {} });
    expect(next.items.map((row) => row.id)).toContain('d');
  });

  it('hearing about the same save twice does not list it twice', () => {
    const once = applyChange(library, { table: 'items', eventType: 'INSERT', new: item('d'), old: {} });
    const twice = applyChange(once, { table: 'items', eventType: 'INSERT', new: item('d'), old: {} });
    expect(twice.items.filter((row) => row.id === 'd')).toHaveLength(1);
  });

  it('a save becomes ready in place', () => {
    const next = applyChange(library, { table: 'items', eventType: 'UPDATE', new: item('b', { status: 'ready', title: 'Board games' }), old: { id: 'b' } });
    expect(next.items.find((row) => row.id === 'b')).toMatchObject({ status: 'ready', title: 'Board games' });
    expect(next.items.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps only the columns the app uses', () => {
    const next = applyChange(library, { table: 'items', eventType: 'UPDATE', new: { ...item('b'), raw_text: 'secret', article: {} }, old: { id: 'b' } });
    expect(next.items.find((row) => row.id === 'b')).not.toHaveProperty('raw_text');
    expect(next.items.find((row) => row.id === 'b')).not.toHaveProperty('article');
  });

  it('a save that was deleted, softly or for good, goes away with its links', () => {
    const soft = applyChange(library, { table: 'items', eventType: 'UPDATE', new: { ...item('b'), deleted_at: '2026-12-24T16:00:00.000Z' }, old: { id: 'b' } });
    expect(soft.items.map((row) => row.id)).toEqual(['a', 'c']);
    expect(soft.links.some((link) => link.item_id === 'b')).toBe(false);
    const hard = applyChange(library, { table: 'items', eventType: 'DELETE', new: {}, old: { id: 'c' } });
    expect(hard.items.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('a save restored by Undo comes back', () => {
    const gone = removeItems(library, ['b']);
    const back = applyChange(gone, { table: 'items', eventType: 'UPDATE', new: { ...item('b'), deleted_at: null }, old: { id: 'b' } });
    expect(back.items.map((row) => row.id)).toContain('b');
  });

  it('Areas appear, change and go', () => {
    const added = applyChange(library, { table: 'areas', eventType: 'INSERT', new: area('hosting', { emoji: '🍲', sort: 3 }), old: {} });
    expect(added.areas.map((row) => row.id)).toEqual(['school', 'fun', 'hosting']);
    const renamed = applyChange(added, { table: 'areas', eventType: 'UPDATE', new: area('hosting', { name: 'Dinners', sort: 3 }), old: { id: 'hosting' } });
    expect(renamed.areas.find((row) => row.id === 'hosting')!.name).toBe('Dinners');
    const removed = applyChange(renamed, { table: 'areas', eventType: 'UPDATE', new: { ...area('fun'), deleted_at: '2026-12-24T16:00:00.000Z' }, old: { id: 'fun' } });
    expect(removed.areas.map((row) => row.id)).toEqual(['school', 'hosting']);
    expect(removed.links.some((link) => link.area_id === 'fun')).toBe(false);
  });

  it('a live Area change keeps "What goes here" (M13)', () => {
    const typed = applyChange(library, { table: 'areas', eventType: 'UPDATE', new: area('fun', { summary: 'Board games and hikes', summary_edited: true }), old: { id: 'fun' } });
    const fun = typed.areas.find((row) => row.id === 'fun')!;
    expect(fun.summary).toBe('Board games and hikes');
    expect(fun.summary_edited).toBe(true);
    const handedBack = applyChange(typed, { table: 'areas', eventType: 'UPDATE', new: area('fun', { summary: null, summary_edited: false }), old: { id: 'fun' } });
    expect(handedBack.areas.find((row) => row.id === 'fun')).toMatchObject({ summary: null, summary_edited: false });
  });

  it('a save is filed, and unfiled', () => {
    const filed = applyChange(library, { table: 'item_areas', eventType: 'INSERT', new: { item_id: 'b', area_id: 'school', user_id: 'u', assigned_by: 'ai' }, old: {} });
    expect(filed.links).toContainEqual({ item_id: 'b', area_id: 'school' });
    expect(applyChange(filed, { table: 'item_areas', eventType: 'INSERT', new: { item_id: 'b', area_id: 'school' }, old: {} }).links).toHaveLength(4);
    const unfiled = applyChange(filed, { table: 'item_areas', eventType: 'DELETE', new: {}, old: { item_id: 'b', area_id: 'fun' } });
    expect(unfiled.links.filter((link) => link.item_id === 'b')).toEqual([{ item_id: 'b', area_id: 'school' }]);
  });

  it('a change it cannot read is ignored', () => {
    expect(applyChange(library, { table: 'items', eventType: 'INSERT', new: { nope: true }, old: {} })).toBe(library);
    expect(applyChange(library, { table: 'reminders', eventType: 'INSERT', new: { id: 'r' }, old: {} })).toBe(library);
    expect(applyChange(EMPTY_LIBRARY, { table: 'item_areas', eventType: 'DELETE', new: {}, old: {} })).toBe(EMPTY_LIBRARY);
  });
});
