import type { CaptureResponse } from '@scribe/shared/capture';
import { describe, expect, it } from 'vitest';

import {
  REVIEW_DISMISS_MS,
  addReminder,
  reminderEdited,
  applyCapture,
  applyFiled,
  asksContext,
  savedToast,
  areaCreated,
  correctionFor,
  dismissAfter,
  holdReview,
  reminderWhen,
  reviewChips,
  reviewSubtitle,
  reviewTitle,
  settlePlan,
  startReview,
  toggleArea,
} from '@/lib/review-logic';

const AREAS = [
  { id: 'school', name: 'School', emoji: '🎓' },
  { id: 'fun', name: 'Fun', emoji: '🎈' },
  { id: 'building', name: 'Building', emoji: '🛠️' },
];
const REMINDER = { id: 'r1', title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' };

const response = (over: Partial<CaptureResponse> = {}): CaptureResponse => ({
  id: 'i1',
  status: 'queued',
  area_ids: ['fun'],
  triage: { kind: 'screenshot', areas: [{ area_id: 'fun', confidence: 0.86 }], new_area: null, reminder: null },
  reminder: null,
  ...over,
});
const lowResponse = (over: Partial<CaptureResponse> = {}): CaptureResponse =>
  response({
    area_ids: [],
    triage: {
      kind: 'note',
      areas: [
        { area_id: 'school', confidence: 0.2 },
        { area_id: 'fun', confidence: 0.4 },
      ],
      new_area: { name: 'Hosting', emoji: '🍲' },
      reminder: null,
    },
    ...over,
  });

const started = startReview({ itemId: 'i1', type: 'screenshot', thumbUri: 'file:///t.jpg', online: true });
const filed = applyCapture(started, response({ reminder: REMINDER }));
const low = applyCapture(started, lowResponse());

describe('the card while the save is on its way', () => {
  it('shows at once, before Scribe has answered', () => {
    expect(started.phase).toBe('saving');
    expect(reviewTitle(started, AREAS)).toBe('Saved');
    expect(reviewSubtitle(started)).toBe('Screenshot · just now');
    expect(reviewChips(started, AREAS)).toEqual([]);
    expect(dismissAfter(started)).toBeNull();
  });
});

describe('a save Scribe filed', () => {
  it('names the Area, emoji first', () => {
    expect(filed.phase).toBe('filed');
    expect(reviewTitle(filed, AREAS)).toBe('Saved to 🎈 Fun');
    expect(reviewSubtitle(filed)).toBe('Screenshot · just now');
  });

  it('names every Area when there are two', () => {
    const two = applyCapture(started, response({ area_ids: ['building', 'school'] }));
    expect(reviewTitle(two, AREAS)).toBe('Saved to 🛠️ Building, 🎓 School');
  });

  it('lists the tagged Area first, lit, then the rest, then New Area', () => {
    expect(reviewChips(filed, AREAS)).toEqual([
      { key: 'fun', kind: 'area', areaId: 'fun', label: '🎈 Fun', on: true },
      { key: 'school', kind: 'area', areaId: 'school', label: '🎓 School', on: false },
      { key: 'building', kind: 'area', areaId: 'building', label: '🛠️ Building', on: false },
      { key: 'new', kind: 'new', label: 'New Area', on: false },
    ]);
  });

  it('a tap adds a second Area; another tap takes it away; the last one cannot be removed', () => {
    const both = toggleArea(filed, 'school');
    expect(both.areaIds).toEqual(['fun', 'school']);
    expect(toggleArea(both, 'fun').areaIds).toEqual(['school']);
    expect(toggleArea(filed, 'fun')).toBe(filed);
  });

  it('goes away by itself after ten seconds, unless it was touched', () => {
    expect(REVIEW_DISMISS_MS).toBe(10_000);
    expect(dismissAfter(filed)).toBe(10_000);
    expect(dismissAfter(holdReview(filed))).toBeNull();
  });

  it('leaves nothing to settle when it closes', () => {
    expect(settlePlan(filed)).toEqual({ kind: 'none' });
  });
});

describe('a save Scribe was unsure about', () => {
  it('asks where it should go', () => {
    expect(low.phase).toBe('low');
    expect(low.areaIds).toEqual([]);
    expect(reviewTitle(low, AREAS)).toBe('Saved. Where should it go?');
  });

  it('offers the new Area first, then its best guess, with nothing lit', () => {
    expect(reviewChips(low, AREAS)).toEqual([
      { key: 'proposal', kind: 'proposal', label: 'New Area: 🍲 Hosting', on: false },
      { key: 'fun', kind: 'area', areaId: 'fun', label: '🎈 Fun', on: false },
      { key: 'school', kind: 'area', areaId: 'school', label: '🎓 School', on: false },
      { key: 'building', kind: 'area', areaId: 'building', label: '🛠️ Building', on: false },
    ]);
  });

  it('one tap picks one Area and the question is answered', () => {
    const picked = toggleArea(low, 'school');
    expect(picked).toMatchObject({ phase: 'filed', areaIds: ['school'], proposal: null });
    expect(reviewTitle(picked, AREAS)).toBe('Saved to 🎓 School');
  });

  it('skipped or ignored: Scribe makes the Area it proposed, keeping the best guess for Undo', () => {
    expect(settlePlan(low)).toEqual({ kind: 'create', proposal: { name: 'Hosting', emoji: '🍲' }, fallbackAreaId: 'fun' });
  });

  it('with nothing to propose it files under the best guess', () => {
    const guess = applyCapture(started, lowResponse({ triage: { kind: 'note', areas: [{ area_id: 'school', confidence: 0.3 }], new_area: null, reminder: null } }));
    expect(settlePlan(guess)).toEqual({ kind: 'file', areaId: 'school' });
  });

  it('with no guess either, the pipeline decides', () => {
    const none = applyCapture(started, lowResponse({ triage: null }));
    expect(none.phase).toBe('low');
    expect(settlePlan(none)).toEqual({ kind: 'leave' });
    expect(reviewChips(none, AREAS).at(-1)).toEqual({ key: 'new', kind: 'new', label: 'New Area', on: false });
  });

  it('a guess for an Area that no longer exists is ignored', () => {
    const gone = applyCapture(started, lowResponse({ triage: { kind: 'note', areas: [{ area_id: 'deleted', confidence: 0.5 }], new_area: null, reminder: null } }));
    expect(reviewChips(gone, AREAS).map((chip) => chip.key)).toEqual(['school', 'fun', 'building', 'new']);
  });

  it('an Area made from the sheet takes the save', () => {
    expect(areaCreated(low, 'hosting')).toMatchObject({ phase: 'filed', areaIds: ['hosting'], proposal: null });
  });

  it('if the pipeline files it first, the card follows', () => {
    const followed = applyFiled(low, ['building']);
    expect(followed).toMatchObject({ phase: 'filed', areaIds: ['building'], proposal: null });
    expect(applyFiled(filed, ['building'])).toBe(filed);
  });
});

describe('a capture made offline', () => {
  const offline = startReview({ itemId: 'i1', type: 'photo', thumbUri: null, online: false });

  it('says it is on the phone and will be sent', () => {
    expect(offline.phase).toBe('offline');
    expect(reviewTitle(offline, AREAS)).toBe('Saved on this iPhone');
    expect(reviewSubtitle(offline)).toBe('Will send when you’re back online');
  });

  it('offers every Area, none lit, and lets one be picked and unpicked', () => {
    expect(reviewChips(offline, AREAS).map((chip) => [chip.key, chip.on])).toEqual([
      ['school', false],
      ['fun', false],
      ['building', false],
      ['new', false],
    ]);
    const picked = toggleArea(offline, 'fun');
    expect(picked.areaIds).toEqual(['fun']);
    expect(picked.phase).toBe('offline');
    expect(toggleArea(picked, 'fun').areaIds).toEqual([]);
  });

  it('stays until it is dismissed, and shows no reminder', () => {
    expect(dismissAfter(offline)).toBeNull();
    expect(offline.reminder).toBeNull();
  });
});

describe('the suggested reminder', () => {
  it('reads like the board', () => {
    expect(reminderWhen({ due_date: '2026-12-24', due_time: '20:00' }, false, '2026-12-24')).toBe('Today, 8:00 PM');
    expect(reminderWhen({ due_date: '2026-12-25', due_time: '07:00' }, false, '2026-12-24')).toBe('Tomorrow, 7:00 AM');
    expect(reminderWhen({ due_date: '2026-12-26', due_time: '10:00' }, false, '2026-12-24')).toBe('Sat, Dec 26, 10:00 AM');
    expect(reminderWhen({ due_date: '2026-12-26', due_time: null }, false, '2026-12-24')).toBe('Sat, Dec 26');
    expect(reminderWhen({ due_date: null, due_time: null }, false, '2026-12-24')).toBe('No date');
    expect(reminderWhen({ due_date: '2026-12-24', due_time: '12:05' }, false, '2026-12-24')).toBe('Today, 12:05 PM');
    expect(reminderWhen({ due_date: '2026-12-24', due_time: '00:30' }, false, '2026-12-24')).toBe('Today, 12:30 AM');
  });

  it('Add turns into Added, once', () => {
    expect(filed.reminderAdded).toBe(false);
    const added = addReminder(filed);
    expect(added.reminderAdded).toBe(true);
    expect(addReminder(added)).toBe(added);
    expect(reminderWhen(REMINDER, true, '2026-12-24')).toBe('Set for Sat, Dec 26, 10:00 AM');
  });

  it('there is nothing to add without a suggestion', () => {
    const plain = applyCapture(started, response());
    expect(addReminder(plain)).toBe(plain);
  });

  it('a suggestion changed in the reminder sheet shows as changed, and added', () => {
    const edited = reminderEdited(filed, { ...REMINDER, title: 'Buy the groceries', due_time: '17:00' });
    expect(edited.reminderAdded).toBe(true);
    expect(edited.reminder).toMatchObject({ id: REMINDER.id, title: 'Buy the groceries', due_time: '17:00' });
    // Another save's reminder changes nothing here.
    expect(reminderEdited(filed, { ...REMINDER, id: 'someone-else' })).toBe(filed);
  });
});

describe('what Scribe learns from a change', () => {
  it('nothing when its choice was kept', () => {
    expect(correctionFor(filed, AREAS)).toBeNull();
    expect(correctionFor(toggleArea(toggleArea(filed, 'school'), 'school'), AREAS)).toBeNull();
  });

  it('the Areas before and after, by name', () => {
    const moved = toggleArea(toggleArea(filed, 'school'), 'fun');
    expect(correctionFor(moved, AREAS)).toEqual({ before: { areas: ['Fun'] }, after: { areas: ['School'] } });
  });

  it('for an unsure save, the best guess is what was corrected', () => {
    expect(correctionFor(toggleArea(low, 'school'), AREAS)).toEqual({ before: { areas: ['Fun'] }, after: { areas: ['School'] } });
    expect(correctionFor(toggleArea(low, 'fun'), AREAS)).toBeNull();
    expect(correctionFor(low, AREAS)).toBeNull();
  });
});

describe('context on the card (M10)', () => {
  it('is not asked for what the person wrote or said themselves', () => {
    expect(asksContext('note')).toBe(false);
    expect(asksContext('chat')).toBe(false);
    expect(asksContext('recording')).toBe(false);
  });
  it('is asked for a link, which has no compose sheet before it', () => {
    for (const type of ['reel', 'video', 'article'] as const) expect(asksContext(type)).toBe(true);
  });
  it('is not asked again for a picture or a document: the compose sheet asked before the save (M13)', () => {
    for (const type of ['screenshot', 'photo', 'document'] as const) expect(asksContext(type)).toBe(false);
  });
});

describe('what is said when the card closes (M10)', () => {
  const start = startReview({ itemId: 'i1', type: 'screenshot', thumbUri: null, online: true });
  it('names the Area and says Scribe is reading it', () => {
    expect(savedToast(applyCapture(start, response()), AREAS)).toEqual({ text: 'Saved to 🎈 Fun', sub: 'Scribe is reading it', areaId: 'fun' });
  });
  it('says a save Scribe has finished is ready', () => {
    expect(savedToast(applyCapture(start, response()), AREAS, true)).toEqual({ text: 'Saved to 🎈 Fun', sub: 'Ready to open', areaId: 'fun' });
  });
  it('says Scribe will file an unsure save', () => {
    expect(savedToast(applyCapture(start, lowResponse()), AREAS)).toMatchObject({ text: 'Saved', sub: 'Scribe is reading it and will file it', areaId: null });
  });
  it('says a save kept on the phone is waiting', () => {
    expect(savedToast(startReview({ itemId: 'i1', type: 'note', thumbUri: null, online: false }), AREAS)).toEqual({ text: 'Saved on this iPhone', sub: 'Will send when you’re back online', areaId: null });
  });
  it('says only that it is saving while Scribe has not answered', () => {
    expect(savedToast(start, AREAS)).toEqual({ text: 'Saved', sub: 'Scribe is reading it', areaId: null });
  });
});
