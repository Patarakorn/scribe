import type { ReminderRow } from '@scribe/shared/reminders';
import { describe, expect, it } from 'vitest';

import { completeRow, createRow, inTurn, patchRow, removeRow, reopenRow, sourceNoun, addedAllToast, suggestionCards, suggestionStack, undoComplete } from '@/lib/reminders-logic';

const TODAY = '2026-12-21'; // a Monday
const NOW = '2026-12-21T15:00:00.000Z';

let seq = 0;
const row = (patch: Partial<ReminderRow> = {}): ReminderRow => ({
  id: `r${++seq}`,
  title: 'Something to do',
  due_date: TODAY,
  due_time: null,
  repeat_rule: null,
  flagged: false,
  status: 'open',
  source_item_id: null,
  created_via: 'manual',
  completed_at: null,
  snoozed_until: null,
  created_at: '2026-12-01T00:00:00Z',
  area_ids: [],
  ...patch,
});

describe('the reminders held on the phone', () => {
  it('adds a new reminder', () => {
    const made = createRow([], { id: 'n1', title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00', repeat_rule: null, flagged: false, area_ids: ['travel'], source_item_id: null }, NOW);
    expect(made).toEqual([
      { id: 'n1', title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00', repeat_rule: null, flagged: false, status: 'open', source_item_id: null, created_via: 'manual', completed_at: null, snoozed_until: null, created_at: NOW, area_ids: ['travel'] },
    ]);
  });

  it('changes one reminder and leaves the rest', () => {
    const rows = [row({ id: 'a' }), row({ id: 'b' })];
    const next = patchRow(rows, 'b', { title: 'Renamed', area_ids: ['fun'] });
    expect(next[0]).toBe(rows[0]);
    expect(next[1]).toMatchObject({ id: 'b', title: 'Renamed', area_ids: ['fun'] });
  });

  it('takes a reminder away', () => {
    expect(removeRow([row({ id: 'a' }), row({ id: 'b' })], 'a').map((entry) => entry.id)).toEqual(['b']);
  });

  it('completing a one-off marks it done', () => {
    const done = completeRow([row({ id: 'a', snoozed_until: '2026-12-21T16:00:00Z' })], 'a', { now: NOW, today: TODAY, completionId: 'c1' });
    expect(done.advanced).toBeNull();
    expect(done.rows).toHaveLength(1);
    expect(done.rows[0]).toMatchObject({ id: 'a', status: 'done', completed_at: NOW, snoozed_until: null });
  });

  it('completing a repeat keeps the finished one and moves the reminder on', () => {
    const weekly = row({ id: 'a', title: 'Push day', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH', flagged: true, area_ids: ['sports'], source_item_id: 'workout', snoozed_until: '2026-12-21T16:00:00Z' });
    const done = completeRow([weekly], 'a', { now: NOW, today: TODAY, completionId: 'c1' });
    expect(done.advanced).toEqual({ next: '2026-12-24', completionId: 'c1' });
    const [moved, finished] = done.rows;
    expect(moved).toMatchObject({ id: 'a', status: 'open', due_date: '2026-12-24', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH', snoozed_until: null });
    expect(finished).toMatchObject({ id: 'c1', title: 'Push day', status: 'done', completed_at: NOW, due_date: TODAY, due_time: '07:00', repeat_rule: null, flagged: true, area_ids: ['sports'], source_item_id: 'workout' });

    // Undo puts both back.
    expect(undoComplete(done.rows, weekly, done.advanced)).toEqual([weekly]);
  });

  it('undoing a one-off opens it again as it was', () => {
    const before = row({ id: 'a', snoozed_until: '2026-12-21T16:00:00Z' });
    const done = completeRow([before], 'a', { now: NOW, today: TODAY, completionId: 'c1' });
    expect(undoComplete(done.rows, before, done.advanced)).toEqual([before]);
  });

  it('opening a finished reminder again clears when it was finished', () => {
    const [open] = reopenRow([row({ id: 'a', status: 'done', completed_at: NOW })], 'a');
    expect(open).toMatchObject({ status: 'open', completed_at: null });
  });

  it('does nothing for a reminder that is not there', () => {
    const rows = [row({ id: 'a' })];
    expect(completeRow(rows, 'nope', { now: NOW, today: TODAY, completionId: 'c1' })).toEqual({ rows, advanced: null });
  });
});

describe('suggestions and sources', () => {
  it('names a save by its kind', () => {
    expect(sourceNoun('screenshot')).toBe('screenshot');
    expect(sourceNoun('reel')).toBe('reel');
    expect(sourceNoun('chat')).toBe('chat');
    expect(sourceNoun('document')).toBe('document');
    expect(sourceNoun('something-new')).toBe('save');
  });

  it('shows a card for each suggestion whose save is still there, soonest first', () => {
    const items = { grocery: { type: 'screenshot', title: 'Hot pot night: the shopping list' }, films: { type: 'chat', title: 'Films from Ana' } };
    const cards = suggestionCards(
      [
        row({ id: 's2', title: 'Pick a film', status: 'suggested', due_date: '2026-12-27', source_item_id: 'films', created_via: 'suggestion' }),
        row({ id: 's1', title: 'Buy groceries', status: 'suggested', due_date: '2026-12-26', due_time: '09:00', source_item_id: 'grocery', created_via: 'suggestion' }),
        row({ id: 's3', title: 'Orphan', status: 'suggested', source_item_id: 'gone', created_via: 'suggestion' }),
        row({ id: 'o1', title: 'Open already', status: 'open', source_item_id: 'grocery' }),
      ],
      items,
      TODAY,
    );
    expect(cards).toEqual([
      { id: 's1', itemId: 'grocery', text: 'Buy groceries from your screenshot, Saturday?', meta: 'From “Hot pot night: the shopping list”', toast: 'Added for Saturday, 9:00 AM' },
      { id: 's2', itemId: 'films', text: 'Pick a film from your chat, Sunday?', meta: 'From “Films from Ana”', toast: 'Added for Sunday' },
    ]);
  });

  it('stops offering a suggestion once its day has gone by', () => {
    const items = { grocery: { type: 'screenshot', title: 'Hot pot night' } };
    const past = row({ id: 'p1', title: 'Buy groceries', status: 'suggested', due_date: '2026-12-20', source_item_id: 'grocery' });
    const undated = row({ id: 'p2', title: 'Sort the receipts', status: 'suggested', due_date: null, source_item_id: 'grocery' });
    expect(suggestionCards([past, undated], items, TODAY).map((card) => card.id)).toEqual(['p2']);
  });
});

describe('inTurn', () => {
  // iOS keeps one set of alert buttons per app, and each change reads the set and writes it back.
  // Three changes at once would each write the set with only their own added.
  it('starts each job only after the one before it has finished', async () => {
    const held: string[] = [];
    const add = (name: string) => async () => {
      const seen = [...held];
      await new Promise((resolve) => setTimeout(resolve, 5));
      held.splice(0, held.length, ...seen, name);
      return name;
    };
    const done = await inTurn([add('list'), add('save'), add('plain')]);
    expect(done).toEqual(['list', 'save', 'plain']);
    expect(held).toEqual(['list', 'save', 'plain']);
  });

  it('goes on after a job that fails', async () => {
    const ran: string[] = [];
    const done = await inTurn([
      async () => {
        throw new Error('no');
      },
      async () => {
        ran.push('second');
        return 2;
      },
    ]);
    expect(ran).toEqual(['second']);
    expect(done).toEqual([undefined, 2]);
  });
});

describe('several suggestions at once (M10)', () => {
  const card = (id: string) => ({ id, itemId: null, text: id, meta: '', toast: '' });
  it('shows nothing when there is none', () => {
    expect(suggestionStack([])).toBeNull();
  });
  it('shows one card, and says how many more wait behind it', () => {
    expect(suggestionStack([card('a')])).toEqual({ first: card('a'), more: 0, moreLabel: null });
    expect(suggestionStack([card('a'), card('b'), card('c')])).toEqual({ first: card('a'), more: 2, moreLabel: '2 more suggestions' });
    expect(suggestionStack([card('a'), card('b')])?.moreLabel).toBe('1 more suggestion');
  });
  it('says how many were added at once', () => {
    expect(addedAllToast(3)).toBe('3 reminders added');
    expect(addedAllToast(1)).toBe('1 reminder added');
  });
});
