// Goals and facts on Profile (PRD 6.11, 11): what a goal lists, how it counts, and how the two
// lists change before the server has answered.
import type { ReminderRow } from '@scribe/shared/reminders';
import { describe, expect, it } from 'vitest';

import { addLine, cleanLine, dragTarget, editLine, goalCount, goalReminders, goalSaves, goalSubline, moveLine, putLine, removeLine, setLineEmoji, sortWrites, type MemoryLine } from '@/lib/goals-logic';
import { EMPTY_LIBRARY, type ItemRow, type Library } from '@/lib/library-logic';

const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  type: 'document',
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
const reminder = (id: string, over: Partial<ReminderRow> = {}): ReminderRow => ({
  id,
  title: id,
  due_date: null,
  due_time: null,
  repeat_rule: null,
  flagged: false,
  status: 'open',
  source_item_id: null,
  created_via: 'manual',
  completed_at: null,
  snoozed_until: null,
  created_at: '2026-12-01T17:00:00.000Z',
  area_ids: [],
  goal_id: 'g1',
  ...over,
});

const library: Library = {
  ...EMPTY_LIBRARY,
  items: [
    item('pm', { captured_at: '2026-12-03T17:00:00.000Z' }),
    item('stories', { type: 'chat', captured_at: '2026-11-24T17:00:00.000Z' }),
    item('source', { hidden_in_areas: true }),
    item('reading', { status: 'understanding' }),
    item('tokyo', { type: 'reel' }),
  ],
  goalLinks: [
    { item_id: 'stories', goal_id: 'g1' },
    { item_id: 'pm', goal_id: 'g1' },
    { item_id: 'source', goal_id: 'g1' },
    { item_id: 'reading', goal_id: 'g1' },
    { item_id: 'gone', goal_id: 'g1' },
    { item_id: 'tokyo', goal_id: 'g2' },
  ],
};
const reminders = [
  reminder('review', { due_date: '2026-12-30' }),
  reminder('reply', { status: 'done', completed_at: '2026-12-20T10:00:00.000Z' }),
  reminder('maybe', { status: 'suggested' }),
  reminder('other', { goal_id: 'g2' }),
  reminder('none', { goal_id: null }),
];

describe('what a goal lists', () => {
  it('lists its saves newest first, without the sources a guide stands for or saves still being read', () => {
    expect(goalSaves(library, 'g1').map((entry) => entry.id)).toEqual(['pm', 'stories']);
    expect(goalSaves(library, 'g3')).toEqual([]);
  });

  it('lists its reminders, open ones first, and never a suggestion nobody answered', () => {
    expect(goalReminders(reminders, 'g1').map((entry) => entry.id)).toEqual(['review', 'reply']);
  });

  it('counts both on the Profile row', () => {
    expect(goalCount(library, reminders, 'g1')).toBe(4);
    expect(goalCount(library, reminders, 'g3')).toBe(0);
  });

  it('says how many of each, in the singular when there is one', () => {
    expect(goalSubline(5, 2)).toBe('5 saves · 2 reminders');
    expect(goalSubline(1, 1)).toBe('1 save · 1 reminder');
    expect(goalSubline(0, 0)).toBe('0 saves · 0 reminders');
  });
});

describe('the lines on Profile', () => {
  const lines: MemoryLine[] = [
    { id: 'a', emoji: '🗾', text: 'Planning a trip to Japan in January' },
    { id: 'b', emoji: '📍', text: 'Wants places grouped by neighborhood' },
  ];

  it('tidies what was typed', () => {
    expect(cleanLine('  Hosting lists\ngo under   Fun  ')).toBe('Hosting lists go under Fun');
    expect(cleanLine('x'.repeat(260)).length).toBe(200);
    expect(cleanLine('   ')).toBe('');
  });

  it('adds a line at the end, with the plain emoji until Scribe picks one', () => {
    expect(addLine(lines, { id: 'c', text: 'Hosting lists go under Fun' }, '📝')).toEqual([...lines, { id: 'c', emoji: '📝', text: 'Hosting lists go under Fun' }]);
    // Adding the same line twice (a second tap) keeps one.
    expect(addLine(addLine(lines, { id: 'c', text: 'x' }, '📝'), { id: 'c', text: 'x' }, '📝')).toHaveLength(3);
  });

  it('takes the emoji Scribe picked when it arrives', () => {
    const added = addLine(lines, { id: 'c', text: 'Hosting lists go under Fun' }, '📝');
    expect(putLine(added, { id: 'c', emoji: '🍲', text: 'Hosting lists go under Fun' })[2].emoji).toBe('🍲');
    expect(putLine(lines, { id: 'z', emoji: '🎯', text: 'New' })).toHaveLength(3);
  });

  it('edits and removes a line, and puts a removed one back where it was', () => {
    expect(editLine(lines, 'b', 'Wants places grouped by city')[1].text).toBe('Wants places grouped by city');
    const { lines: fewer, undo } = removeLine(lines, 'a');
    expect(fewer.map((line) => line.id)).toEqual(['b']);
    expect(undo(fewer)).toEqual(lines);
    // Undo after something else was added still puts it first.
    expect(undo([...fewer, { id: 'c', emoji: '📝', text: 'New' }]).map((line) => line.id)).toEqual(['a', 'b', 'c']);
    expect(removeLine(lines, 'nope').lines).toEqual(lines);
  });
});

// M12: goals are put in the person's own order by dragging, and the emoji of a goal or a fact can be changed.
describe('the order of the goals', () => {
  const goals: MemoryLine[] = [
    { id: 'a', emoji: '🎯', text: 'Land a product role', sort: 0 },
    { id: 'b', emoji: '🗼', text: 'Tokyo in January', sort: 1 },
    { id: 'c', emoji: '🏋️', text: 'Bench 100 kg', sort: 2 },
    { id: 'd', emoji: '🤖', text: 'Ship the agent', sort: 3 },
  ];
  const order = (lines: readonly MemoryLine[]) => lines.map((line) => line.id).join('');

  it('moves a goal to a place and numbers the list from 0 again', () => {
    const moved = moveLine(goals, 'd', 1);
    expect(order(moved)).toBe('adbc');
    expect(moved.map((line) => line.sort)).toEqual([0, 1, 2, 3]);
    expect(order(moveLine(goals, 'a', 3))).toBe('bcda');
  });

  it('stays inside the list, and leaves it alone for a goal that is not there or does not move', () => {
    expect(order(moveLine(goals, 'b', 99))).toBe('acdb');
    expect(order(moveLine(goals, 'b', -4))).toBe('bacd');
    expect(order(moveLine(goals, 'zz', 0))).toBe('abcd');
    expect(order(moveLine(goals, 'c', 2))).toBe('abcd');
  });

  it('writes only the goals whose number changed', () => {
    expect(sortWrites(goals, moveLine(goals, 'd', 2))).toEqual([{ id: 'd', sort: 2 }, { id: 'c', sort: 3 }]);
    expect(sortWrites(goals, moveLine(goals, 'c', 2))).toEqual([]);
  });

  it('numbers every goal the first time, when they all still have the same number', () => {
    const fresh = goals.map((line) => ({ ...line, sort: 0 }));
    const moved = moveLine(fresh, 'b', 0);
    expect(order(moved)).toBe('bacd');
    // "b" is first and already 0; the other three each need their place written.
    expect(sortWrites(fresh, moved)).toEqual([{ id: 'a', sort: 1 }, { id: 'c', sort: 2 }, { id: 'd', sort: 3 }]);
    // A list read before the order was kept (no number at all) is written in full.
    const bare = goals.map(({ sort: _sort, ...line }) => line);
    expect(sortWrites(bare, moveLine(bare, 'd', 0))).toHaveLength(4);
  });

  it('turns how far a row was dragged into the place it lands', () => {
    // Rows are 50 pt tall: half a row or more counts as the next place.
    expect(dragTarget(1, 0, 50, 4)).toBe(1);
    expect(dragTarget(1, 24, 50, 4)).toBe(1);
    expect(dragTarget(1, 26, 50, 4)).toBe(2);
    expect(dragTarget(1, -60, 50, 4)).toBe(0);
    expect(dragTarget(1, 400, 50, 4)).toBe(3);
    expect(dragTarget(2, -400, 50, 4)).toBe(0);
  });

  it('changes the emoji of one line', () => {
    expect(setLineEmoji(goals, 'b', '✈️')[1]).toEqual({ id: 'b', emoji: '✈️', text: 'Tokyo in January', sort: 1 });
    expect(setLineEmoji(goals, 'zz', '✈️')).toEqual(goals);
  });
});
