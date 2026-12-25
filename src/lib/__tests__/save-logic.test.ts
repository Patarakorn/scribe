import { describe, expect, it } from 'vitest';

import {
  actionablePill,
  addActionable,
  availableViews,
  editActionable,
  eventReminder,
  kickerLine,
  moveActionable,
  openView,
  removeActionable,
  reminderFor,
  splitDone,
  suggestionState,
  toggleActionable,
  viewLabel,
  type Actionable,
  type SaveDetail,
} from '@/lib/save-logic';
import { codeSegments, collapsed, threadCaption } from '@/lib/thread-logic';
import { calendarDetails, mapsUrl } from '@/lib/event-logic';

const act = (id: string, ord: number, over: Partial<Actionable> = {}): Actionable => ({ id, ord, text: id, detail: null, url: null, reminder_title: null, done: false, user_edited: false, reminder_id: null, ...over });
const detail = (over: Partial<SaveDetail['item']> = {}, actionables: Actionable[] = [], reminders: SaveDetail['reminders'] = []): SaveDetail => ({
  item: {
    id: 'i1',
    type: 'screenshot',
    status: 'ready',
    title: 'Hot pot night groceries',
    title_edited: false,
    dek: null,
    view: 'article',
    view_data: null,
    article: { kicker: null, headline: 'Hot pot night groceries', dek: null, source_line: null, hero: null, blocks: [], marks: [], pages: [] },
    context_note: null,
    rewriting: false,
    source_line: 'From a screenshot, saved Dec 18',
    source_url: null,
    original_path: 'u/i1/original.jpg',
    original_name: null,
    original_mime: 'image/jpeg',
    thumb_path: 'u/i1/thumb.jpg',
    raw_text: null,
    captured_at: '2026-12-18T17:00:00.000Z',
    calendar_added_at: null,
    ...over,
  },
  actionables,
  reminders,
});
const THREAD = { assistant_name: 'ChatGPT', takeaways: ['Start read-only.'], turns: [{ role: 'user', text: 'How?' }, { role: 'assistant', text: 'Like this.' }] };
const EVENT = { title: 'Winter concert', organizer: 'University Symphony', starts_at: '2027-01-16T20:00:00', ends_at: null, timezone: 'America/New_York', venue: 'Sanders Theatre', address: '45 Quincy St, Cambridge', lat: null, lng: null, url: null, details: [{ label: 'Price', value: 'Students $10' }] };

describe('views a save can be shown as', () => {
  it('offers what the save has data for, its own view first, and always the article', () => {
    expect(availableViews(detail())).toEqual(['article']);
    expect(availableViews(detail({ view: 'list' }, [act('a', 0)]))).toEqual(['list', 'article']);
    expect(availableViews(detail({ view: 'article' }, [act('a', 0)]))).toEqual(['list', 'article']);
    expect(availableViews(detail({ view: 'thread', view_data: THREAD }))).toEqual(['thread', 'article']);
    expect(availableViews(detail({ view: 'event', view_data: EVENT }, [act('a', 0)]))).toEqual(['event', 'list', 'article']);
    expect(availableViews(detail({ view: 'media_only', article: null }))).toEqual(['media_only']);
  });

  it('opens in the stored view when the save can be shown that way, else as an article', () => {
    expect(openView(detail({ view: 'list' }, [act('a', 0)]))).toBe('list');
    expect(openView(detail({ view: 'list' }))).toBe('article');
    expect(openView(detail({ view: 'thread', view_data: EVENT }))).toBe('article');
    expect(openView(detail({ view: 'map' }))).toBe('article');
    expect(openView(detail({ view: 'media_only', article: null }))).toBe('media_only');
    expect(openView(detail({ view: 'article', view_data: EVENT }))).toBe('article');
  });

  it('names each view as the design does', () => {
    expect(['article', 'list', 'thread', 'event'].map((view) => viewLabel(view as never))).toEqual(['Article', 'List', 'Thread', 'Event']);
  });

  it('writes the kicker from the Areas, the type and the day', () => {
    expect(kickerLine(['Fun'], 'screenshot', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Fun · Screenshot · Saved Dec 18');
    expect(kickerLine(['Travel', 'Fun'], 'reel', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Travel, Fun · Reel · Saved Dec 18');
    expect(kickerLine([], 'note', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Note · Saved Dec 18');
  });
});

describe('actionables', () => {
  const list = [act('a', 0), act('b', 1, { done: true }), act('c', 2)];

  it('keeps open items first and ticked ones under Done, each in order', () => {
    expect(splitDone([act('c', 2), act('b', 1, { done: true }), act('a', 0)])).toEqual({ open: [act('a', 0), act('c', 2)], done: [act('b', 1, { done: true })] });
  });

  it('ticks and unticks', () => {
    expect(toggleActionable(list, 'a').find((entry) => entry.id === 'a')!.done).toBe(true);
    expect(toggleActionable(list, 'b').find((entry) => entry.id === 'b')!.done).toBe(false);
  });

  it('edits the words and marks the item as the person’s own', () => {
    const next = editActionable(list, 'a', '  Buy tofu  ');
    expect(next[0]).toMatchObject({ text: 'Buy tofu', user_edited: true });
    expect(editActionable(list, 'a', '   ')).toBe(list);
  });

  it('adds at the end, removes, and renumbers after a move', () => {
    const added = addActionable(list, 'new', ' Chili oil ');
    expect(added.at(-1)).toMatchObject({ id: 'new', text: 'Chili oil', ord: 3, user_edited: true, done: false });
    expect(addActionable(list, 'new', '  ')).toBe(list);
    expect(removeActionable(list, 'b').map((entry) => entry.id)).toEqual(['a', 'c']);
    const moved = moveActionable(list, 'c', 0);
    expect(moved.map((entry) => [entry.id, entry.ord])).toEqual([['c', 0], ['a', 1], ['b', 2]]);
    expect(moveActionable(list, 'a', 99).map((entry) => entry.id)).toEqual(['b', 'c', 'a']);
  });
});

describe('reminders from a save', () => {
  const suggested = { id: 'r1', title: 'Buy groceries', due_date: '2026-12-24', due_time: '18:00:00', status: 'suggested', created_via: 'suggestion' };

  it('offers Scribe’s suggested time until it is taken', () => {
    expect(suggestionState(detail({}, [], [suggested]), '2026-12-24')).toEqual({ reminderId: 'r1', set: false, label: 'Remind me today at 6 PM', short: 'Today 6 PM', toast: 'Reminder set · Today 6 PM' });
    expect(suggestionState(detail({}, [], [{ ...suggested, status: 'open' }]), '2026-12-24')).toMatchObject({ set: true, label: 'Reminder set for today, 6:00 PM' });
    expect(suggestionState(detail(), '2026-12-24')).toBeNull();
    expect(suggestionState(detail({}, [], [{ ...suggested, due_date: null }]), '2026-12-24')).toBeNull();
    expect(suggestionState(detail({}, [], [{ ...suggested, status: 'dismissed' }]), '2026-12-24')).toBeNull();
  });

  it('builds the reminder a row sets, from the item’s own words and the suggested time', () => {
    const state = detail({}, [act('a', 0, { text: 'Sesame sauce', reminder_title: 'Buy sesame sauce' })], [suggested]);
    expect(reminderFor(state, 'a')).toEqual({ title: 'Buy sesame sauce', due_date: '2026-12-24', due_time: '18:00:00' });
    expect(reminderFor(detail({}, [act('a', 0, { text: 'Eggs' })], [suggested]), 'a')?.title).toBe('Eggs');
    expect(reminderFor(detail({}, [act('a', 0)]), 'a')).toBeNull();
  });

  it('shows a pill on a row only when there is a time to offer, and the short time once set', () => {
    const own = { id: 'r2', title: 'Eggs', due_date: '2026-12-24', due_time: '18:00:00', status: 'open', created_via: 'actionable' };
    expect(actionablePill(detail({}, [act('a', 0)], [suggested]), 'a', '2026-12-24')).toEqual({ set: false, label: 'Remind me' });
    expect(actionablePill(detail({}, [act('a', 0, { reminder_id: 'r2' })], [suggested, own]), 'a', '2026-12-24')).toEqual({ set: true, label: 'Today 6 PM' });
    expect(actionablePill(detail({}, [act('a', 0)]), 'a', '2026-12-24')).toBeNull();
    expect(actionablePill(detail({}, [], [suggested]), 'missing', '2026-12-24')).toBeNull();
  });

  it('knows whether the event’s reminder is set', () => {
    expect(eventReminder(detail({}, [], [suggested]))).toEqual({ set: false, due_date: null });
    expect(eventReminder(detail({}, [], [{ ...suggested, status: 'open', due_date: '2027-01-15' }]))).toEqual({ set: true, due_date: '2027-01-15' });
  });
});

describe('thread', () => {
  it('captions the conversation', () => {
    expect(threadCaption('ChatGPT', '2026-12-16T17:00:00.000Z', 6, 'America/New_York')).toBe('ChatGPT · Dec 16 · 6 messages');
    expect(threadCaption('Claude', '2026-12-16T17:00:00.000Z', 1, 'America/New_York')).toBe('Claude · Dec 16 · 1 message');
  });

  it('splits code out of an answer', () => {
    expect(codeSegments('Use this:\n```json\n{ "allow": ["Read"] }\n```\nThen restart.')).toEqual([
      { kind: 'text', text: 'Use this:' },
      { kind: 'code', text: '{ "allow": ["Read"] }' },
      { kind: 'text', text: 'Then restart.' },
    ]);
    expect(codeSegments('No code here.')).toEqual([{ kind: 'text', text: 'No code here.' }]);
  });

  it('collapses an answer over 300 characters to its first paragraph', () => {
    const long = `First paragraph.\n\n${'More words. '.repeat(40)}`;
    expect(collapsed(long)).toBe('First paragraph.');
    expect(collapsed('Short answer.')).toBeNull();
  });
});

describe('event', () => {
  it('builds the calendar entry, two hours long when the flyer gives no end', () => {
    const entry = calendarDetails(EVENT, 'America/Los_Angeles')!;
    expect(entry).toMatchObject({ title: 'Winter concert', location: 'Sanders Theatre, 45 Quincy St, Cambridge', timeZone: 'America/New_York', allDay: false });
    expect(entry.startDate.toISOString()).toBe('2027-01-17T01:00:00.000Z');
    expect(entry.endDate.toISOString()).toBe('2027-01-17T03:00:00.000Z');
    expect(entry.notes).toContain('Price: Students $10');
  });

  it('makes an all-day entry from a date alone, and none without a date', () => {
    const allDay = calendarDetails({ ...EVENT, starts_at: '2027-01-16' }, 'America/New_York')!;
    expect(allDay.allDay).toBe(true);
    expect(calendarDetails({ ...EVENT, starts_at: null }, 'America/New_York')).toBeNull();
  });

  it('opens Maps on the place by name and address, or its coordinates', () => {
    expect(mapsUrl(EVENT)).toBe('https://maps.apple.com/?q=Sanders%20Theatre%2C%2045%20Quincy%20St%2C%20Cambridge');
    expect(mapsUrl({ ...EVENT, lat: 42.3759, lng: -71.1149 })).toBe('https://maps.apple.com/?q=Sanders%20Theatre&ll=42.3759,-71.1149');
    expect(mapsUrl({ ...EVENT, venue: null, address: null })).toBeNull();
  });
});
