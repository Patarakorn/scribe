// M12: the bar on an opened save (its view tabs, and what choosing one does), the "…" menu, and
// what Share hands to the system.
import { describe, expect, it } from 'vitest';

import { barTabs, chooseTab, headlineChange, makeDefault, menuEntries, MENU, shareMessage, shownView, tabFade, TABS_THAT_FIT, VIEW_ICONS } from '@/lib/save-bar-logic';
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
