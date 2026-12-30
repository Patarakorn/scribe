import { describe, expect, it } from 'vitest';

import {
  actionablePill,
  addActionable,
  availableViews,
  deckOf,
  editActionable,
  eventReminder,
  followOf,
  kickerLine,
  moveActionable,
  openView,
  placeReminder,
  removeActionable,
  reminderFor,
  splitDone,
  suggestionState,
  toggleActionable,
  transcriptOf,
  viewLabel,
  type Actionable,
  type SaveDetail,
} from '@/lib/save-logic';
import type { MapPlace } from '@/lib/map-logic';
import { codeSegments, collapsed, threadCaption } from '@/lib/thread-logic';
import { calendarDetails, mapsUrl } from '@/lib/event-logic';

const act = (id: string, ord: number, over: Partial<Actionable> = {}): Actionable => ({ id, ord, text: id, detail: null, url: null, reminder_title: null, done: false, user_edited: false, reminder_id: null, ...over });
const detail = (over: Partial<SaveDetail['item']> = {}, actionables: Actionable[] = [], reminders: SaveDetail['reminders'] = [], places: MapPlace[] = []): SaveDetail => ({
  item: {
    id: 'i1',
    type: 'screenshot',
    status: 'ready',
    title: 'Hot pot night groceries',
    title_edited: false,
    text_edited: false,
    dek: null,
    view: 'article',
    view_data: null,
    article: { kicker: null, headline: 'Hot pot night groceries', dek: null, source_line: null, hero: null, blocks: [], marks: [], pages: [] },
    context_note: null,
    rewriting: false,
    source_line: 'From a screenshot, saved Dec 18',
    source_url: null,
    source_platform: null,
    source_author: null,
    duration_seconds: null,
    original_path: 'u/i1/original.jpg',
    original_name: null,
    original_mime: 'image/jpeg',
    thumb_path: 'u/i1/thumb.jpg',
    raw_text: null,
    captured_at: '2026-12-18T17:00:00.000Z',
    calendar_added_at: null,
    audio_delete_after: null,
    audio_deleted_at: null,
    recovered_seconds: null,
    ...over,
  },
  actionables,
  reminders,
  places,
  segments: [],
  notes: [],
});
const spot = (ord: number, over: Partial<MapPlace> = {}): MapPlace => ({ id: `p${ord}`, ord, name: `Place ${ord}`, neighborhood: null, address: null, note: null, lat: 35.6, lng: 139.7, geocode_status: 'found', t_seconds: null, ...over });
const TRANSCRIPT = { summary: ['The talk is about the loop around the model.'], key_points: ['The harness decides what the model sees.'], chapters: [{ t_start: 42, title: 'The loop', summary: 'Propose, run, read.' }] };
const THREAD = { assistant_name: 'ChatGPT', takeaways: ['Start read-only.'], turns: [{ role: 'user', text: 'How?' }, { role: 'assistant', text: 'Like this.' }] };
const EVENT = { title: 'Winter concert', organizer: 'University Symphony', starts_at: '2027-01-16T20:00:00', ends_at: null, timezone: 'America/New_York', venue: 'Sanders Theatre', address: '45 Quincy St, Cambridge', lat: null, lng: null, url: null, details: [{ label: 'Price', value: 'Students $10' }] };
const FOLLOW = {
  kind: 'workout',
  total_minutes: 25,
  ingredients: [],
  sections: [{ title: 'Press', steps: [{ name: 'Bench press', detail: 'Bar to the lower chest.', sets: 4, reps: '8', rest_seconds: 60, duration_seconds: null, t_seconds: 12 }] }],
};
const DECK = {
  page_count: 2,
  key_points: ['Small islands hold fewer species.'],
  pages: [
    { n: 1, image_path: 'u/i1/page-001.jpg', thumb_path: 'u/i1/page-001-s.jpg', title: 'Island biogeography', notes: 'The title slide.', terms: [], width: 1600, height: 900 },
    { n: 2, image_path: 'u/i1/page-002.jpg', thumb_path: 'u/i1/page-002-s.jpg', title: 'Area', notes: 'Bigger islands hold more species.', terms: ['species'], width: 1600, height: 900 },
  ],
};

describe('views a save can be shown as', () => {
  it('shows a workout or a recipe as its steps, with the list and the article on offer', () => {
    const workout = detail({ type: 'reel', view: 'follow_along', view_data: FOLLOW }, [act('a', 0)]);
    expect(followOf(workout)?.sections[0].steps[0].name).toBe('Bench press');
    expect(availableViews(workout)).toEqual(['follow_along', 'list', 'article']);
    expect(openView(workout)).toBe('follow_along');
    expect(viewLabel('follow_along')).toBe('Steps');
    // "Show as… Article" is remembered, and the steps stay on offer.
    expect(openView(detail({ type: 'reel', view: 'article', view_data: FOLLOW }))).toBe('article');
    expect(availableViews(detail({ type: 'reel', view: 'article', view_data: FOLLOW }))).toEqual(['follow_along', 'article']);
    // Steps are never read out of another view's data.
    expect(followOf(detail({ view: 'follow_along', view_data: THREAD }))).toBeNull();
    expect(openView(detail({ view: 'follow_along', view_data: null }))).toBe('article');
    for (const other of [THREAD, EVENT, TRANSCRIPT, DECK]) expect(followOf(detail({ type: 'video', view_data: other }))).toBeNull();
  });

  it('shows lecture slides as a deck once their pages are drawn', () => {
    const slides = detail({ type: 'document', view: 'deck', view_data: DECK }, [act('a', 0)]);
    expect(deckOf(slides)?.pages).toHaveLength(2);
    expect(availableViews(slides)).toEqual(['deck', 'list', 'article']);
    expect(openView(slides)).toBe('deck');
    expect(viewLabel('deck')).toBe('Slides');
    // A deck with no page to show is read as its article.
    expect(deckOf(detail({ type: 'document', view: 'deck', view_data: { ...DECK, pages: [] } }))).toBeNull();
    expect(openView(detail({ type: 'document', view: 'deck', view_data: { ...DECK, pages: [] } }))).toBe('article');
    for (const other of [THREAD, EVENT, TRANSCRIPT, FOLLOW]) expect(deckOf(detail({ type: 'document', view_data: other }))).toBeNull();
    // Nothing else is mistaken for steps or slides.
    expect(availableViews(detail({ type: 'video', view: 'transcript', view_data: TRANSCRIPT }))).toEqual(['transcript', 'article']);
  });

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
    expect(openView(detail({ view: 'transcript' }))).toBe('article');
    expect(openView(detail({ view: 'media_only', article: null }))).toBe('media_only');
    expect(openView(detail({ view: 'article', view_data: EVENT }))).toBe('article');
  });

  it('names each view as the design does', () => {
    expect(['article', 'list', 'thread', 'event', 'transcript', 'map'].map((view) => viewLabel(view as never))).toEqual(['Article', 'List', 'Thread', 'Event', 'Transcript', 'Map']);
  });

  it('shows a long video as its transcript, with the article one tap away', () => {
    const video = detail({ type: 'video', view: 'transcript', view_data: TRANSCRIPT, source_url: 'https://www.youtube.com/watch?v=t00lperm123' });
    expect(transcriptOf(video)?.chapters[0].title).toBe('The loop');
    expect(availableViews(video)).toEqual(['transcript', 'article']);
    expect(openView(video)).toBe('transcript');
    // "Show as… Article" is remembered, and the transcript stays on offer.
    expect(openView(detail({ type: 'video', view: 'article', view_data: TRANSCRIPT }))).toBe('article');
    expect(availableViews(detail({ type: 'video', view: 'article', view_data: TRANSCRIPT }))).toEqual(['transcript', 'article']);
    // Chapters belong to something with a running time.
    expect(transcriptOf(detail({ type: 'screenshot', view: 'transcript', view_data: TRANSCRIPT }))).toBeNull();
    expect(transcriptOf(detail({ type: 'video', view: 'transcript', view_data: THREAD }))).toBeNull();
  });

  it('shows a save of places as a map', () => {
    const reel = detail({ type: 'reel', view: 'map' }, [], [], [spot(0), spot(1), spot(2)]);
    expect(availableViews(reel)).toEqual(['map', 'article']);
    expect(openView(reel)).toBe('map');
    // Before any place has been found there is still a list of them to show.
    expect(openView(detail({ type: 'reel', view: 'map' }, [], [], [spot(0, { lat: null, lng: null, geocode_status: 'pending' })]))).toBe('map');
    // A save with a place or two offers the map without opening on it.
    const flyer = detail({ view: 'event', view_data: EVENT }, [act('a', 0)], [], [spot(0)]);
    expect(availableViews(flyer)).toEqual(['event', 'map', 'list', 'article']);
    expect(openView(flyer)).toBe('event');
  });

  it('writes the kicker from the Areas, the type and the day', () => {
    expect(kickerLine(['Fun'], 'screenshot', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Fun · Screenshot · Saved Dec 18');
    expect(kickerLine(['Travel', 'Fun'], 'reel', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Travel, Fun · Reel · Saved Dec 18');
    expect(kickerLine([], 'note', '2026-12-18T17:00:00.000Z', 'America/New_York')).toBe('Note · Saved Dec 18');
  });
});

describe('a reminder to go to a place', () => {
  const suggestion = { id: 'r1', title: 'Plan the Tokyo trip', due_date: '2026-12-22', due_time: '19:00:00', status: 'suggested', created_via: 'suggestion' };

  it('is offered at the time Scribe suggested for the save, or with no time when there is none', () => {
    expect(placeReminder(detail({}, [], [suggestion]), 'Sushi Nami', '2026-12-21')).toEqual({ set: false, reminderId: null, label: 'Remind me', title: 'Go to Sushi Nami', due_date: '2026-12-22', due_time: '19:00:00' });
    expect(placeReminder(detail(), 'Sushi Nami', '2026-12-21')).toMatchObject({ set: false, label: 'Remind me', due_date: null, due_time: null });
  });

  it('shows its time once set, and belongs to that place only', () => {
    const own = { id: 'r2', title: 'Go to Sushi Nami', due_date: '2026-12-22', due_time: '19:00:00', status: 'open', created_via: 'manual' };
    const set = detail({}, [], [suggestion, own]);
    expect(placeReminder(set, 'Sushi Nami', '2026-12-21')).toMatchObject({ set: true, reminderId: 'r2', label: 'Tomorrow 7 PM' });
    expect(placeReminder(set, 'Kissa Lune', '2026-12-21')).toMatchObject({ set: false, label: 'Remind me' });
    expect(placeReminder(detail({}, [], [{ ...own, due_date: null, due_time: null }]), 'Sushi Nami', '2026-12-21')).toMatchObject({ set: true, label: 'Reminder set' });
    expect(placeReminder(detail({}, [], [{ ...own, status: 'done' }]), 'Sushi Nami', '2026-12-21')).toMatchObject({ set: false });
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
