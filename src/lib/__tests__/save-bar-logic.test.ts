// M12: the bar on an opened save (its view tabs, and what choosing one does), the "…" menu, and
// what Share hands to the system.
import { describe, expect, it } from 'vitest';

import { barTabs, chooseTab, headlineChange, makeDefault, menuEntries, MENU, shareMessage, shownView, tabFade, tabSpan, TABS_THAT_FIT, VIEW_ICONS } from '@/lib/save-bar-logic';
import { asksContext } from '@/lib/review-logic';
import { SAVE_VIEWS, type Actionable, type SaveDetail } from '@/lib/save-logic';
import type { MapPlace } from '@/lib/map-logic';

const act = (id: string, ord: number): Actionable => ({ id, ord, text: id, detail: null, url: null, reminder_title: null, done: false, user_edited: false, reminder_id: null });
const spot = (ord: number): MapPlace => ({ id: `p${ord}`, ord, name: `Place ${ord}`, neighborhood: null, address: null, note: null, lat: 35.6, lng: 139.7, geocode_status: 'found', t_seconds: null });
const TRANSCRIPT = { summary: ['The talk is about the loop around the model.'], key_points: [], chapters: [{ t_start: 42, title: 'The loop', summary: null }] };
const VIDEO = 'Title: How an agent harness works\n\nTranscript:\n[0:00] The model proposes.\n[0:42] The harness runs it.';
const detail = (over: Partial<SaveDetail['item']> = {}, actionables: Actionable[] = [], places: MapPlace[] = []): SaveDetail => ({
  item: {
    id: 'i1',
    type: 'screenshot',
    status: 'ready',
    title: 'Hot pot night groceries',
    title_edited: false,
    text_edited: false,
    dek: 'What to buy for Saturday.',
    view: 'article',
    view_data: null,
    article: { kicker: null, headline: 'Hot pot night groceries', dek: 'What to buy for Saturday.', source_line: null, hero: null, blocks: [{ type: 'p', text: 'Tofu and napa cabbage.' }], marks: [], pages: [] },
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
  reminders: [],
  places,
  segments: [],
  notes: [],
});
const video = (over: Partial<SaveDetail['item']> = {}, actionables: Actionable[] = [], places: MapPlace[] = []) => detail({ type: 'video', view: 'transcript', view_data: TRANSCRIPT, raw_text: VIDEO, source_url: 'https://youtu.be/abc', ...over }, actionables, places);
const ids = (entries: readonly { id: string }[]) => entries.map((entry) => entry.id);

describe('the view tabs on the bar', () => {
  it('are none for a save with one view', () => {
    expect(barTabs(['article'], 'article')).toEqual({ tabs: [], scrolls: false });
    expect(barTabs(['media_only'], 'media_only')).toEqual({ tabs: [], scrolls: false });
  });

  it('are one for each view the save has, in the order Scribe lists them, with its label and icon', () => {
    const { tabs, scrolls } = barTabs(['transcript', 'list', 'article'], 'transcript');
    expect(tabs).toEqual([
      { view: 'transcript', label: 'Transcript', icon: VIEW_ICONS.transcript, selected: true },
      { view: 'list', label: 'List', icon: VIEW_ICONS.list, selected: false },
      { view: 'article', label: 'Article', icon: VIEW_ICONS.article, selected: false },
    ]);
    expect(scrolls).toBe(false);
  });

  it('select the view that is on screen, whichever the save opens in', () => {
    const { tabs } = barTabs(['list', 'article'], 'article');
    expect(tabs.map((tab) => tab.selected)).toEqual([false, true]);
  });

  it('scroll sideways once there are more than three', () => {
    expect(TABS_THAT_FIT).toBe(3);
    expect(barTabs(['transcript', 'map', 'list', 'article'], 'map').scrolls).toBe(true);
    expect(barTabs(['transcript', 'map', 'article'], 'map').scrolls).toBe(false);
  });

  it('have an icon for every view there is', () => {
    for (const view of SAVE_VIEWS) expect(VIEW_ICONS[view]).toBeTruthy();
  });

  it('follow what the save can show', () => {
    const full = video({}, [act('a', 0)], [spot(0)]);
    expect(barTabs(['transcript', 'map', 'list', 'article'], shownView(full, null)).tabs.map((tab) => tab.view)).toEqual(['transcript', 'map', 'list', 'article']);
  });
});

describe('choosing a tab and "Make this the default"', () => {
  it('shows the view the save opens in until a tab is chosen', () => {
    const save = video();
    expect(shownView(save, null)).toBe('transcript');
    expect(shownView(save, 'article')).toBe('article');
    // A view the save cannot show (an old link, a list whose items were all removed) falls back.
    expect(shownView(save, 'list')).toBe('transcript');
  });

  it('a tab changes the view for this visit and writes nothing', () => {
    expect(chooseTab('article')).toEqual({ override: 'article', write: null });
    expect(chooseTab('map')).toEqual({ override: 'map', write: null });
  });

  it('"Make this the default" is what writes the view the save opens in', () => {
    const save = video();
    // The view on screen stays the one chosen for this visit: the stored view reaches the screen a moment
    // later, and a page that went back to the old default in between would be drawn twice.
    expect(makeDefault(save, 'article')).toEqual({ override: 'article', write: 'article' });
  });

  it('writes nothing when the view on screen already is the default, or is one the save cannot show', () => {
    const save = video();
    expect(makeDefault(save, 'transcript')).toEqual({ override: 'transcript', write: null });
    expect(makeDefault(save, 'deck')).toEqual({ override: null, write: null });
  });
});

describe('the edges of the tab row', () => {
  it('do not fade when every tab is in view', () => {
    expect(tabFade({ x: 0, content: 150, width: 150 })).toEqual({ left: false, right: false });
    expect(tabFade({ x: 0, content: 0, width: 0 })).toEqual({ left: false, right: false });
  });

  it('fade on the side that has more tabs past it', () => {
    expect(tabFade({ x: 0, content: 220, width: 150 })).toEqual({ left: false, right: true });
    expect(tabFade({ x: 40, content: 220, width: 150 })).toEqual({ left: true, right: true });
    expect(tabFade({ x: 70, content: 220, width: 150 })).toEqual({ left: true, right: false });
  });

  it('take a point or two of slack, so a row that fits does not flicker', () => {
    expect(tabFade({ x: 1, content: 151.5, width: 150 })).toEqual({ left: false, right: false });
    // The row bounces past its start when it is pulled.
    expect(tabFade({ x: -12, content: 150, width: 150 })).toEqual({ left: false, right: false });
  });
});

describe('the "…" menu', () => {
  it('is built from one list, in the order it is shown', () => {
    expect(MENU.map((entry) => entry.id)).toEqual(['original', 'context', 'add', 'edit', 'default', 'rewrite', 'delete']);
  });

  it('offers a read screenshot its original, a context note, Edit and Delete', () => {
    const entries = menuEntries(detail(), 'article');
    expect(ids(entries)).toEqual(['original', 'context', 'add', 'edit', 'delete']);
    expect(entries.map((entry) => entry.label)).toEqual(['Open original', 'Add context', 'Add to this save', 'Edit', 'Delete']);
    expect(entries.find((entry) => entry.id === 'delete')?.destructive).toBe(true);
    expect(entries.filter((entry) => entry.destructive).length).toBe(1);
  });

  it('says "Edit context" once there is a note', () => {
    expect(menuEntries(detail({ context_note: 'For Saturday' }), 'article').find((entry) => entry.id === 'context')?.label).toBe('Edit context');
  });

  it('does not offer to add context to what the person typed or said, but an existing note can be edited', () => {
    for (const type of ['note', 'chat', 'recording'] as const) {
      expect(ids(menuEntries(detail({ type }), 'article'))).not.toContain('context');
      expect(ids(menuEntries(detail({ type, context_note: 'From before' }), 'article'))).toContain('context');
    }
    for (const type of ['screenshot', 'photo', 'document', 'reel', 'video', 'article'] as const) expect(ids(menuEntries(detail({ type }), 'article'))).toContain('context');
  });

  it('goes by its own rule, not the review card’s: the card asks only a link since M13, the opened save takes a note for anything Scribe reads', () => {
    for (const type of ['screenshot', 'photo', 'document'] as const) {
      expect(asksContext(type)).toBe(false);
      expect(ids(menuEntries(detail({ type }), 'article'))).toContain('context');
    }
  });

  it('does not offer a note while the save is being written again: one sent then would not be stored', () => {
    expect(ids(menuEntries(detail({ rewriting: true }), 'article'))).not.toContain('context');
    expect(ids(menuEntries(detail({ rewriting: true, context_note: 'For Saturday' }), 'article'))).not.toContain('context');
  });

  it('offers "Make this the default" only on a view the save does not open in', () => {
    const save = video({}, [act('a', 0)]);
    expect(ids(menuEntries(save, 'transcript'))).not.toContain('default');
    expect(ids(menuEntries(save, 'article'))).toContain('default');
    expect(menuEntries(save, 'list').find((entry) => entry.id === 'default')?.label).toBe('Make this the default');
  });

  it('offers Edit where there are words to edit: the article and the transcript', () => {
    const save = video({}, [act('a', 0)], [spot(0)]);
    expect(ids(menuEntries(save, 'transcript'))).toContain('edit');
    expect(ids(menuEntries(save, 'article'))).toContain('edit');
    expect(ids(menuEntries(save, 'list'))).not.toContain('edit');
    expect(ids(menuEntries(save, 'map'))).not.toContain('edit');
    // An article with no words of its own can still be given a summary line (since the review of M12:
    // a summary line that was emptied could otherwise never be written again).
    expect(ids(menuEntries(detail({ dek: null, article: { kicker: null, headline: 'x', dek: null, source_line: null, hero: null, blocks: [], marks: [], pages: [] } }), 'article'))).toContain('edit');
    // A photo kept as it is has no article at all.
    expect(ids(menuEntries(detail({ dek: null, article: null, view: 'media_only' }), 'media_only'))).not.toContain('edit');
  });

  it('offers "Rewrite from the original" only for a save whose words were edited', () => {
    expect(ids(menuEntries(detail(), 'article'))).not.toContain('rewrite');
    const entries = menuEntries(detail({ text_edited: true }), 'article');
    expect(ids(entries)).toEqual(['original', 'context', 'add', 'edit', 'rewrite', 'delete']);
    expect(entries.find((entry) => entry.id === 'rewrite')?.label).toBe('Rewrite from the original');
  });

  it('leaves out what changes the words while the save is being written again', () => {
    expect(ids(menuEntries(detail({ rewriting: true, text_edited: true }), 'article'))).toEqual(['original', 'delete']);
  });

  it('offers a plain photo its original, a context note and Delete', () => {
    expect(ids(menuEntries(detail({ type: 'photo', article: null, dek: null, view: 'media_only' }), 'media_only'))).toEqual(['original', 'context', 'add', 'delete']);
  });
});

describe('Share', () => {
  it('hands over the headline, the summary line and the link, a blank line between', () => {
    expect(shareMessage({ title: 'Six counters worth the wait', dek: 'In Tokyo.', source_url: 'https://example.com/reel' })).toBe('Six counters worth the wait\n\nIn Tokyo.\n\nhttps://example.com/reel');
    expect(shareMessage({ title: 'A typed note', dek: null, source_url: null })).toBe('A typed note');
  });
});

describe('the headline', () => {
  it('is saved when its words changed, as one line', () => {
    expect(headlineChange('Hot pot night', '  Hot pot\nSaturday ')).toBe('Hot pot Saturday');
  });

  it('is left alone when it was emptied or not changed', () => {
    expect(headlineChange('Hot pot night', '   ')).toBeNull();
    expect(headlineChange('Hot pot night', ' Hot pot  night ')).toBeNull();
    expect(headlineChange(null, 'A name')).toBe('A name');
  });
});

// Found on the Mac (M12 V13): at 375 pt, with "Transcript" chosen on a save of three views, the row
// was cut in the empty space before the third tab's icon. The fade had nothing to fade, and
// nothing showed that a third tab was there. The window is now cut through a tab's icon.
describe('the part of the tab row that shows', () => {
  // As drawn at 375 pt: the chosen tab with its name, then two 38 pt tabs, 2 pt apart.
  const TRANSCRIPT_FIRST = [
    { x: 0, width: 103 },
    { x: 105, width: 38 },
    { x: 145, width: 38 },
  ];
  // The winter concert: Event, Map, List and Article, with the chosen one named.
  const concert = (chosen: number, named = 80) =>
    [0, 1, 2, 3].reduce<{ x: number; width: number }[]>((row, index) => {
      const x = index === 0 ? 0 : row[index - 1].x + row[index - 1].width + 2;
      return [...row, { x, width: index === chosen ? named : 38 }];
    }, []);
  const end = (span: { start: number; width: number }) => span.start + span.width;

  it('is the whole row when every tab fits, or nothing is measured yet', () => {
    expect(tabSpan(TRANSCRIPT_FIRST, 190, 0)).toBeNull();
    expect(tabSpan(TRANSCRIPT_FIRST, 182, 0)).toBeNull();
    expect(tabSpan([], 160, 0)).toBeNull();
    expect(tabSpan(TRANSCRIPT_FIRST, 0, 0)).toBeNull();
  });

  it('cuts through the first tab that does not fit, so most of its icon fades out at the edge', () => {
    // 175 pt leaves room for 30 of the third tab's 38: it is cut at 60% of its width.
    expect(tabSpan(TRANSCRIPT_FIRST, 175, 0)).toEqual({ start: 0, width: expect.closeTo(145 + 0.6 * 38) });
  });

  it('cuts through the tab before when too little of that tab would show (375 pt, Transcript chosen)', () => {
    // 162.5 pt: only 17.5 of the third tab fits, short of its icon; the second is cut instead.
    expect(tabSpan(TRANSCRIPT_FIRST, 162.5, 0)).toEqual({ start: 0, width: expect.closeTo(105 + 0.6 * 38) });
  });

  it('never ends in the space after the chosen tab: the row moves along so the next tab shows (375 pt, List chosen)', () => {
    // From the start, the room ends half a point into Article, which would then not show at all.
    const row = concert(2);
    const span = tabSpan(row, 162.5, 2)!;
    expect(span.start).toBeCloseTo(40 + 0.4 * 38);
    expect(end(span)).toBe(200);
    expect(span.width).toBeLessThanOrEqual(162.5);
  });

  it('shows the chosen tab whole when it is far along, with part of a tab fading at the left', () => {
    const row = concert(3, 85);
    const span = tabSpan(row, 162.5, 3)!;
    expect(span.start).toBeCloseTo(40 + 0.4 * 38);
    expect(end(span)).toBe(205);
  });

  it('shows as much of the row as the room allows, not only the chosen tab', () => {
    // At 402 pt with Article chosen: cutting through Map rather than List keeps more of the row on screen.
    const span = tabSpan(concert(3, 95), 185.5, 3)!;
    expect(span.start).toBeCloseTo(40 + 0.4 * 38);
    expect(span.width).toBeCloseTo(215 - span.start);
  });

  it('cuts both edges in the middle of a long row', () => {
    const MIDDLE = [0, 40, 80].map((x) => ({ x, width: 38 })).concat([{ x: 120, width: 70 }, { x: 192, width: 38 }, { x: 232, width: 38 }]);
    const span = tabSpan(MIDDLE, 150, 3)!;
    // The left edge goes through a tab before the chosen one, the right through one after it, PEEK of each showing.
    expect([0.4 * 38, 40 + 0.4 * 38, 80 + 0.4 * 38].some((at) => Math.abs(at - span.start) < 0.01)).toBe(true);
    expect([192 + 0.6 * 38, 232 + 0.6 * 38].some((at) => Math.abs(at - end(span)) < 0.01)).toBe(true);
    expect(span.start).toBeLessThanOrEqual(120);
    expect(end(span)).toBeGreaterThanOrEqual(190);
    expect(span.width).toBeLessThanOrEqual(150);
  });

  it('stays at its beginning when the chosen tab is whole there, cutting at the right', () => {
    // At 402 pt with Map chosen, four tabs are a few points too wide: Article is cut, Event stays whole.
    const span = tabSpan(concert(1, 70), 185.5, 1, 4)!;
    expect(span.start).toBe(0);
    expect(end(span)).toBeCloseTo(152 + 0.6 * 38);
  });

  it('ends after the space that follows the last tab, so a row that ends there does not fade', () => {
    const span = tabSpan(concert(3, 85), 162.5, 3, 4)!;
    expect(end(span)).toBe(209);
  });

  it('starts at the chosen tab when even it is wider than the room', () => {
    expect(tabSpan(concert(1, 200), 162.5, 1)).toEqual({ start: 40, width: 162.5 });
  });
});
