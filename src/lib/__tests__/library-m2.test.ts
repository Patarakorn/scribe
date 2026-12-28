import { describe, expect, it } from 'vitest';

import { applyChange, areaCards, areasWaitingForCover, EMPTY_LIBRARY, fileCounts, fileRows, filterRows, galleryRows, relatedItems, type AreaRow, type ItemRow, type Library, type SaveRow } from '@/lib/library-logic';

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
  status: 'ready',
  duration_seconds: null,
  error: null,
  title: id,
  dek: null,
  view: 'article',
  thumb_path: `u/${id}/thumb.jpg`,
  original_path: `u/${id}/original.jpg`,
  original_mime: 'image/jpeg',
  original_name: null,
  source_url: null,
  import_batch_id: null,
  hidden_in_areas: false,
  rewriting: false,
  captured_at: '2026-12-18T17:00:00.000Z',
  ...over,
});
const row = (over: Partial<ItemRow> & { id: string }, kind: SaveRow['kind'] = 'ready'): SaveRow => ({ item: item(over.id, over), kind });

describe('Area filter chips', () => {
  const rows = [
    row({ id: 'shot', type: 'screenshot' }),
    row({ id: 'photo', type: 'photo' }),
    row({ id: 'reel', type: 'reel' }),
    row({ id: 'pdf', type: 'document' }),
    row({ id: 'note', type: 'note' }),
    row({ id: 'chat', type: 'chat' }),
    row({ id: 'rec', type: 'recording' }),
  ];
  const ids = (list: SaveRow[]) => list.map((entry) => entry.item.id);

  it('shows everything under All and the matching types under each chip', () => {
    expect(ids(filterRows(rows, 'all'))).toEqual(['shot', 'photo', 'reel', 'pdf', 'note', 'chat', 'rec']);
    expect(ids(filterRows(rows, 'screenshots'))).toEqual(['shot', 'photo']);
    expect(ids(filterRows(rows, 'videos'))).toEqual(['reel']);
    expect(ids(filterRows(rows, 'documents'))).toEqual(['pdf', 'note']);
    expect(ids(filterRows(rows, 'chats'))).toEqual(['chat']);
    expect(ids(filterRows(rows, 'recordings'))).toEqual(['rec']);
  });
});

describe('Gallery', () => {
  it('holds only saves that are read and have a picture, never recordings or chats', () => {
    const rows = [
      row({ id: 'shot' }),
      row({ id: 'reading' }, 'reading'),
      row({ id: 'failed' }, 'failed'),
      row({ id: 'note', type: 'note', thumb_path: null }),
      row({ id: 'chat', type: 'chat', thumb_path: 'u/chat/thumb.jpg' }),
      row({ id: 'rec', type: 'recording', thumb_path: 'u/rec/thumb.jpg' }),
      row({ id: 'reel', type: 'reel' }),
    ];
    expect(galleryRows(rows).map((entry) => entry.item.id)).toEqual(['shot', 'reel']);
  });
});

describe('Areas grid', () => {
  const library: Library = {
    ...EMPTY_LIBRARY,
    areas: [area('fun', { cover_status: 'painting' }), area('school'), area('travel', { cover_path: 'u/travel/c.jpg', cover_status: 'ready' }), area('career', { cover_status: 'failed' })],
    items: [item('a'), item('b')],
    links: [
      { item_id: 'a', area_id: 'fun' },
      { item_id: 'b', area_id: 'career' },
    ],
  };

  it('says what a plain cover is waiting for, and shimmers while one is painted', () => {
    const cards = Object.fromEntries(areaCards(library, []).map((card) => [card.area.id, card]));
    expect(cards.fun).toMatchObject({ coverNote: 'Painting the cover', painting: true });
    expect(cards.school).toMatchObject({ coverNote: 'Cover comes with the first save', painting: false });
    expect(cards.travel).toMatchObject({ coverNote: '', painting: false });
    expect(cards.career).toMatchObject({ coverNote: '', painting: false });
  });

  it('asks for a first cover when a read save is filed into an Area that has none', () => {
    // b is read; school has no cover, travel has one, fun is being painted, career failed last time.
    expect(areasWaitingForCover(library, 'b', ['school', 'travel', 'fun', 'career'])).toEqual(['school', 'career']);
    // A save still being read gets its cover from the pipeline, which knows what the save is about.
    const reading: Library = { ...library, items: [item('a', { status: 'understanding' }), item('b')] };
    expect(areasWaitingForCover(reading, 'a', ['school'])).toEqual([]);
    expect(areasWaitingForCover(library, 'gone', ['school'])).toEqual([]);
  });

  it('hears a cover arrive', () => {
    const next = applyChange(library, {
      table: 'areas',
      eventType: 'UPDATE',
      old: {},
      new: { id: 'fun', name: 'Fun', emoji: '🎈', created_at: '2026-12-01T00:00:00.000Z', cover_path: 'u/fun/c.jpg', cover_status: 'ready', cover_focus: 'left', cover_alternates: ['u/fun/c.jpg', 'u/fun/d.jpg'] },
    });
    expect(next.areas[0]).toMatchObject({ cover_path: 'u/fun/c.jpg', cover_status: 'ready', cover_focus: 'left', cover_alternates: ['u/fun/c.jpg', 'u/fun/d.jpg'] });
  });

  it('hears a save start and stop rewriting, and change how it opens', () => {
    const next = applyChange(library, {
      table: 'items',
      eventType: 'UPDATE',
      old: {},
      new: { id: 'a', type: 'screenshot', status: 'ready', captured_at: '2026-12-18T17:00:00.000Z', rewriting: true, view: 'list', original_mime: 'image/jpeg', original_path: 'u/a/original.jpg' },
    });
    expect(next.items[0]).toMatchObject({ rewriting: true, view: 'list', original_mime: 'image/jpeg', original_path: 'u/a/original.jpg' });
  });
});

describe('Files', () => {
  const library: Library = {
    ...EMPTY_LIBRARY,
    areas: [area('fun'), area('travel')],
    items: [
      item('shot', { captured_at: '2026-12-18T17:00:00.000Z' }),
      item('reel', { type: 'reel', captured_at: '2026-12-20T17:00:00.000Z' }),
      item('note', { type: 'note', thumb_path: null, captured_at: '2026-12-19T17:00:00.000Z' }),
      item('chat', { type: 'chat', thumb_path: null }),
      item('hidden', { hidden_in_areas: true, captured_at: '2026-12-10T17:00:00.000Z' }),
    ],
    links: [
      { item_id: 'shot', area_id: 'fun' },
      { item_id: 'reel', area_id: 'travel' },
      { item_id: 'reel', area_id: 'fun' },
    ],
  };

  it('counts every save under its kind', () => {
    expect(fileCounts(library)).toEqual({ all: 5, images: 2, links: 1, documents: 0, recordings: 0, chats: 1, notes: 1 });
  });

  it('lists newest first with the Areas each one is in, in the order the Areas are shown', () => {
    const rows = fileRows(library, 'all');
    expect(rows.map((entry) => entry.item.id)).toEqual(['reel', 'note', 'shot', 'chat', 'hidden']);
    expect(rows[0].areaNames).toEqual(['Fun', 'Travel']);
    expect(rows[1].areaNames).toEqual([]);
    expect(fileRows(library, 'images').map((entry) => entry.item.id)).toEqual(['shot', 'hidden']);
    expect(fileRows(library, 'documents')).toEqual([]);
  });
});

describe('Related', () => {
  it('offers up to four other read saves from the save’s first Area', () => {
    const library: Library = {
      ...EMPTY_LIBRARY,
      areas: [area('fun'), area('travel')],
      items: [item('a'), item('b'), item('c', { status: 'understanding' }), item('d'), item('e'), item('f'), item('g'), item('other')],
      links: [...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ item_id: id, area_id: 'fun' })), { item_id: 'other', area_id: 'travel' }],
    };
    expect(relatedItems(library, 'a').map((entry) => entry.id)).toEqual(['b', 'd', 'e', 'f']);
    expect(relatedItems(library, 'other')).toEqual([]);
    expect(relatedItems(library, 'missing')).toEqual([]);
  });
});
