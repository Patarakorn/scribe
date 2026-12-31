// M17, on the phone: Dismiss all for suggested reminders, choosing several saves in an Area and
// what can be done with them, the review card that waits for the person, and the language setting.
import { describe, expect, it } from 'vitest';

import { EMPTY_LIBRARY, type AreaRow, type ItemRow, type Library, type SaveRow } from '@/lib/library-logic';
import { languageSetting } from '@/lib/profile-logic';
import { dismissedAllToast } from '@/lib/reminders-logic';
import * as review from '@/lib/review-logic';
import { bulkToast, combineBlock, MAX_SELECTED_COMBINE, movePlan, selectable, toggleSelected, undoMovePlan } from '@/lib/select-logic';

const area = (id: string): AreaRow => ({ id, name: id[0].toUpperCase() + id.slice(1), emoji: '💼', cover_style: 'painting', cover_path: null, cover_status: 'none', cover_focus: null, cover_alternates: [], created_by: 'user', sort: 0, created_at: '2026-12-01T00:00:00.000Z' });
const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  type: 'note',
  status: 'ready',
  duration_seconds: null,
  error: null,
  title: id,
  dek: null,
  view: 'article',
  thumb_path: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  source_url: null,
  import_batch_id: null,
  hidden_in_areas: false,
  rewriting: false,
  captured_at: '2026-12-01T17:00:00.000Z',
  ...over,
});

// a and b are in Fun; b is also in School; g is a guide made of c and d, which sit in Fun hidden.
const library: Library = {
  ...EMPTY_LIBRARY,
  areas: [area('fun'), area('school'), area('trips')],
  items: [item('a'), item('b'), item('c', { hidden_in_areas: true }), item('d', { hidden_in_areas: true }), item('g', { type: 'document' }), item('r', { status: 'understanding' }), item('x', { status: 'failed' })],
  links: [
    { item_id: 'a', area_id: 'fun' },
    { item_id: 'b', area_id: 'fun' },
    { item_id: 'b', area_id: 'school' },
    { item_id: 'g', area_id: 'fun' },
    { item_id: 'r', area_id: 'fun' },
    { item_id: 'x', area_id: 'fun' },
  ],
  relations: [
    { id: 'r1', parent_item_id: 'g', child_item_id: 'c', kind: 'combined', status: 'accepted', reason: null, in_guide: true },
    { id: 'r2', parent_item_id: 'g', child_item_id: 'd', kind: 'combined', status: 'accepted', reason: null, in_guide: true },
  ],
};

describe('Dismiss all on suggested reminders', () => {
  it('says how many went, in one line', () => {
    expect(dismissedAllToast(3)).toBe('3 suggestions dismissed');
    expect(dismissedAllToast(1)).toBe('1 suggestion dismissed');
  });
});

describe('choosing saves in an Area', () => {
  it('a tap picks a save and a second tap lets it go, in the order they were picked', () => {
    const one = toggleSelected([], 'a');
    const two = toggleSelected(one, 'b');
    expect(two).toEqual(['a', 'b']);
    expect(toggleSelected(two, 'a')).toEqual(['b']);
  });

  it('only a save the server has can be picked: not one still on this phone, nor one being recorded', () => {
    const row = (kind: SaveRow['kind']): SaveRow => ({ item: item('a'), kind });
    expect(selectable(row('ready'))).toBe(true);
    expect(selectable(row('reading'))).toBe(true);
    expect(selectable(row('failed'))).toBe(true);
    expect(selectable(row('queued'))).toBe(false);
    expect(selectable(row('recording'))).toBe(false);
  });

  it('Move takes the saves out of this Area and into the other, and keeps every other Area they are in', () => {
    expect(movePlan(library, ['a', 'b'], 'fun', 'trips')).toEqual([
      { itemId: 'a', before: ['fun'], after: ['trips'] },
      { itemId: 'b', before: ['fun', 'school'], after: ['school', 'trips'] },
    ]);
  });

  it('a save already in the Area it is moved to is only taken out of this one', () => {
    expect(movePlan(library, ['b'], 'fun', 'school')).toEqual([{ itemId: 'b', before: ['fun', 'school'], after: ['school'] }]);
  });

  it('moving to the Area they are already in changes nothing', () => {
    expect(movePlan(library, ['a', 'b'], 'fun', 'fun')).toEqual([]);
  });

  it('Undo puts every save back where it was', () => {
    const plan = movePlan(library, ['a', 'b'], 'fun', 'trips');
    expect(undoMovePlan(plan)).toEqual([
      { itemId: 'a', before: ['trips'], after: ['fun'] },
      { itemId: 'b', before: ['school', 'trips'], after: ['fun', 'school'] },
    ]);
  });

  it('Combine needs two to twenty saves Scribe has read, and none that is already combined', () => {
    expect(combineBlock(library, ['a'])).toBe('Pick two or more to combine');
    expect(combineBlock(library, ['a', 'b'])).toBeNull();
    expect(combineBlock(library, ['a', 'g'])).toBe('A combined save can’t be combined again');
    expect(combineBlock(library, ['a', 'r'])).toBe('Wait until Scribe has read them');
    expect(combineBlock(library, ['a', 'x'])).toBe('Wait until Scribe has read them');
    const many = Array.from({ length: MAX_SELECTED_COMBINE + 1 }, (_, n) => `s${n}`);
    const big: Library = { ...library, items: many.map((id) => item(id)) };
    expect(MAX_SELECTED_COMBINE).toBe(20);
    expect(combineBlock(big, many)).toBe('Up to 20 at a time');
    expect(combineBlock(big, many.slice(0, 20))).toBeNull();
  });

  it('each action ends with one line for the lot', () => {
    expect(bulkToast({ kind: 'move', count: 2, areaName: 'Trips' })).toBe('Moved 2 saves to Trips');
    expect(bulkToast({ kind: 'move', count: 1, areaName: 'Trips' })).toBe('Moved 1 save to Trips');
    expect(bulkToast({ kind: 'new', count: 3, areaName: 'Tokyo' })).toBe('Made Tokyo with 3 saves');
    expect(bulkToast({ kind: 'combine', count: 3 })).toBe('Combining 3 saves');
    expect(bulkToast({ kind: 'delete', count: 4 })).toBe('Deleted 4 saves');
    expect(bulkToast({ kind: 'delete', count: 1 })).toBe('Deleted 1 save');
  });
});

describe('the review card after a capture', () => {
  it('never leaves by itself: there is no timer left to run out', () => {
    expect('REVIEW_DISMISS_MS' in review).toBe(false);
    expect('dismissAfter' in review).toBe(false);
  });
});

describe('the language Scribe writes in', () => {
  it('is the source’s own unless one was chosen', () => {
    expect(languageSetting({})).toBe('auto');
    expect(languageSetting({ language: 'th' })).toBe('th');
    // Something the app does not offer (an older or a newer build wrote it) reads as the default.
    expect(languageSetting({ language: 'klingon' })).toBe('auto');
  });
});
