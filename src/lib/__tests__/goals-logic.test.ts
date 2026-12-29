// Goals and facts on Profile (PRD 6.11, 11): what a goal lists, how it counts, and how the two
// lists change before the server has answered.
import type { ReminderRow } from '@scribe/shared/reminders';
import { describe, expect, it } from 'vitest';

import { addLine, cleanLine, editLine, goalCount, goalReminders, goalSaves, goalSubline, putLine, removeLine, type MemoryLine } from '@/lib/goals-logic';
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
