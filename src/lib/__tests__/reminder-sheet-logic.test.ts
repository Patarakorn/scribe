import { describe, expect, it } from 'vitest';

import {
  canSave,
  dayChips,
  editSheet,
  newSheet,
  repeatChips,
  setDay,
  setRepeat,
  setTime,
  setTitle,
  sheetLabels,
  acceptFailure,
  acceptOutcome,
  suggestionSheet,
  suggestionWrite,
  timeChips,
  toPayload,
  toggleArea,
  toggleWeekday,
  weekdayChips,
} from '@/lib/reminder-sheet-logic';

// The design's "today": Sunday, December 20, 2026.
const TODAY = '2026-12-20';

describe('the reminder sheet', () => {
  it('opens for a new reminder on today, with no time and no repeat', () => {
    const sheet = newSheet(TODAY);
    expect(sheet).toMatchObject({ mode: 'new', id: null, title: '', due_date: TODAY, due_time: null, repeat: 'never', weekdays: [], areaIds: [], flagged: false });
    expect(sheetLabels(sheet)).toEqual({ heading: 'New reminder', action: 'Add reminder' });
    expect(canSave(sheet)).toBe(false);
  });

  it('starts from the list it was opened in', () => {
    expect(newSheet(TODAY, { areaIds: ['travel'] }).areaIds).toEqual(['travel']);
    expect(newSheet(TODAY, { flagged: true }).flagged).toBe(true);
  });

  it('opens on an existing reminder for editing', () => {
    const sheet = editSheet({ id: 'r3', title: 'Push day, 25 minutes', due_date: TODAY, due_time: '16:30:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH', flagged: true, area_ids: ['sports'], source_item_id: 'workout' });
    expect(sheet).toMatchObject({ mode: 'edit', id: 'r3', title: 'Push day, 25 minutes', due_date: TODAY, due_time: '16:30', repeat: 'weekly', weekdays: [0, 3], areaIds: ['sports'], flagged: true, sourceItemId: 'workout' });
    expect(sheetLabels(sheet)).toEqual({ heading: 'Reminder details', action: 'Save changes' });
    expect(canSave(sheet)).toBe(true);
  });

  it('opens on the review card’s suggestion as details that are added, not saved', () => {
    const sheet = editSheet({ id: 's1', title: 'Buy groceries', due_date: '2026-12-26', due_time: '09:00', repeat_rule: null, flagged: false, area_ids: [], source_item_id: 'grocery' }, 'review');
    expect(sheet.mode).toBe('review');
    expect(sheetLabels(sheet)).toEqual({ heading: 'Reminder details', action: 'Add reminder' });
  });

  it('offers today, tomorrow and the coming Saturday, and a date of one’s own', () => {
    const chips = dayChips(newSheet(TODAY), TODAY);
    expect(chips.days.map((chip) => [chip.label, chip.day, chip.on])).toEqual([
      ['Today', '2026-12-20', true],
      ['Tomorrow', '2026-12-21', false],
      ['Sat, Dec 26', '2026-12-26', false],
    ]);
    expect(chips.custom).toEqual({ label: 'Pick a date', on: false });

    const own = dayChips(setDay(newSheet(TODAY), '2026-12-23'), TODAY);
    expect(own.days.every((chip) => !chip.on)).toBe(true);
    expect(own.custom).toEqual({ label: 'Wed, Dec 23', on: true });
  });

  it('on a Friday and on a Saturday the third day is the Saturday after tomorrow', () => {
    expect(dayChips(newSheet('2026-12-25'), '2026-12-25').days[2]).toMatchObject({ label: 'Sat, Jan 2', day: '2027-01-02' });
    expect(dayChips(newSheet('2026-12-26'), '2026-12-26').days[2]).toMatchObject({ label: 'Sat, Jan 2', day: '2027-01-02' });
  });

  it('offers no time, three set times, and a time of one’s own', () => {
    const chips = timeChips(newSheet(TODAY));
    expect(chips.times.map((chip) => [chip.label, chip.time, chip.on])).toEqual([
      ['No time', null, true],
      ['9:00 AM', '09:00', false],
      ['2:00 PM', '14:00', false],
      ['8:00 PM', '20:00', false],
    ]);
    expect(chips.custom).toEqual({ label: 'Pick a time', on: false });
    const own = timeChips(setTime(newSheet(TODAY), '16:30'));
    expect(own.times.every((chip) => !chip.on)).toBe(true);
    expect(own.custom).toEqual({ label: '4:30 PM', on: true });
  });

  it('typing a date into the title picks the day and the time', () => {
    const typed = setTitle(newSheet(TODAY), 'Call the ryokan Saturday 9am', { title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00' });
    expect(typed).toMatchObject({ title: 'Call the ryokan Saturday 9am', due_date: '2026-12-26', due_time: '09:00' });
    // A day with no time leaves the chosen time alone.
    const later = setTitle(setTime(newSheet(TODAY), '14:00'), 'Laundry tomorrow', { title: 'Laundry', due_date: '2026-12-21', due_time: null });
    expect(later).toMatchObject({ due_date: '2026-12-21', due_time: '14:00' });
    // Nothing read: only the words change.
    expect(setTitle(setDay(newSheet(TODAY), '2026-12-23'), 'Laundry', null)).toMatchObject({ title: 'Laundry', due_date: '2026-12-23' });
  });

  it('Weekly shows the days of the week and starts on the reminder’s own day', () => {
    const base = setDay(newSheet(TODAY), '2026-12-21');
    expect(repeatChips(base).map((chip) => [chip.label, chip.on])).toEqual([['Never', true], ['Daily', false], ['Weekly', false], ['Monthly', false]]);
    expect(weekdayChips(base)).toBeNull();

    const weekly = setRepeat(base, 'weekly');
    expect(weekly.weekdays).toEqual([0]);
    expect(weekdayChips(weekly)?.map((chip) => [chip.label, chip.name, chip.on])).toEqual([
      ['M', 'Mon', true],
      ['T', 'Tue', false],
      ['W', 'Wed', false],
      ['T', 'Thu', false],
      ['F', 'Fri', false],
      ['S', 'Sat', false],
      ['S', 'Sun', false],
    ]);
    expect(toggleWeekday(weekly, 3).weekdays).toEqual([0, 3]);
    expect(toggleWeekday(toggleWeekday(weekly, 3), 0).weekdays).toEqual([3]);
    // Days chosen before are kept when Weekly is chosen again.
    expect(setRepeat(setRepeat(toggleWeekday(weekly, 3), 'never'), 'weekly').weekdays).toEqual([0, 3]);
  });

  it('several Areas can be chosen', () => {
    const sheet = toggleArea(toggleArea(newSheet(TODAY), 'travel'), 'fun');
    expect(sheet.areaIds).toEqual(['travel', 'fun']);
    expect(toggleArea(sheet, 'travel').areaIds).toEqual(['fun']);
  });

  it('saves what was chosen, with the date words taken out of the title', () => {
    const typed = setTitle(newSheet(TODAY, { areaIds: ['travel'] }), '  Call the ryokan Saturday 9am ', { title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00' });
    expect(canSave(typed)).toBe(true);
    expect(toPayload(typed, { title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00' })).toEqual({
      title: 'Call the ryokan',
      due_date: '2026-12-26',
      due_time: '09:00',
      repeat_rule: null,
      flagged: false,
      area_ids: ['travel'],
      source_item_id: null,
    });
    // Nothing read from the title: the title is kept as typed, trimmed.
    expect(toPayload(setTitle(newSheet(TODAY), '  Reply to the recruiter ', null), null).title).toBe('Reply to the recruiter');
  });

  it('keeps the words in the title when the day they named was changed by hand', () => {
    const parsed = { title: 'Book the yakitori counter', due_date: '2027-01-04', due_time: null };
    const typed = setTitle(newSheet(TODAY), 'Book the yakitori counter for Jan 4', parsed);
    expect(toPayload(typed, parsed).title).toBe('Book the yakitori counter');
    // The reminder is for tomorrow; "Jan 4" was part of what to do.
    const moved = setDay(typed, '2026-12-21');
    expect(toPayload(moved, parsed)).toMatchObject({ title: 'Book the yakitori counter for Jan 4', due_date: '2026-12-21' });
    // A time chosen by hand does not undo a day that was read.
    expect(toPayload(setTime(typed, '09:00'), parsed)).toMatchObject({ title: 'Book the yakitori counter', due_time: '09:00' });
    // A time that was read and then changed does.
    const timed = { title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00' };
    expect(toPayload(setTime(setTitle(newSheet(TODAY), 'Call the ryokan Saturday 9am', timed), '14:00'), timed).title).toBe('Call the ryokan Saturday 9am');
  });

  it('saves a weekly repeat on a day it falls on', () => {
    // Tomorrow is a Monday; the repeat is Monday and Thursday.
    const weekly = toggleWeekday(setRepeat(setTime(setTitle(setDay(newSheet(TODAY), '2026-12-21'), 'Push day', null), '07:00'), 'weekly'), 3);
    expect(toPayload(weekly, null)).toMatchObject({ due_date: '2026-12-21', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH' });
    // The day chosen is not one of the repeat's days: it starts on the first one that is.
    const moved = toggleWeekday(toggleWeekday(setRepeat(setTitle(setDay(newSheet(TODAY), '2026-12-22'), 'Push day', null), 'weekly'), 1), 3);
    expect(moved.weekdays).toEqual([3]);
    expect(toPayload(moved, null)).toMatchObject({ due_date: '2026-12-24', repeat_rule: 'FREQ=WEEKLY;BYDAY=TH' });
    // Every day unticked: it repeats on its own day.
    const bare = toggleWeekday(setRepeat(setTitle(setDay(newSheet(TODAY), '2026-12-22'), 'Push day', null), 'weekly'), 1);
    expect(toPayload(bare, null)).toMatchObject({ due_date: '2026-12-22', repeat_rule: 'FREQ=WEEKLY;BYDAY=TU' });
  });

  it('saves daily and monthly repeats', () => {
    const base = setTitle(setDay(newSheet(TODAY), '2026-12-31'), 'Pay rent', null);
    expect(toPayload(setRepeat(base, 'daily'), null).repeat_rule).toBe('FREQ=DAILY');
    expect(toPayload(setRepeat(base, 'monthly'), null).repeat_rule).toBe('FREQ=MONTHLY;BYMONTHDAY=31');
  });

  it('a repeat needs a day, so a reminder with none starts today', () => {
    const undated = editSheet({ id: 'x', title: 'Stretch', due_date: null, due_time: null, repeat_rule: null, flagged: false, area_ids: [], source_item_id: null });
    expect(toPayload(undated, null).due_date).toBeNull();
    expect(toPayload(setRepeat(undated, 'daily'), null, TODAY)).toMatchObject({ due_date: TODAY, repeat_rule: 'FREQ=DAILY' });
  });
});

// M12: a suggested reminder can be changed before it is added.
describe('a suggestion opened before Add', () => {
  const suggestion = { id: 's1', title: 'Book the counter for Jan 4', due_date: '2026-12-27', due_time: '10:00:00', repeat_rule: null, flagged: false, area_ids: [] as string[], source_item_id: 'reel' };

  it('opens the reminder sheet filled in with what Scribe suggested, to be added', () => {
    const sheet = suggestionSheet(suggestion, ['travel']);
    expect(sheet).toMatchObject({ mode: 'review', id: 's1', title: 'Book the counter for Jan 4', due_date: '2026-12-27', due_time: '10:00', repeat: 'never', flagged: false, sourceItemId: 'reel' });
    expect(sheetLabels(sheet)).toEqual({ heading: 'Reminder details', action: 'Add reminder' });
    expect(canSave(sheet)).toBe(true);
  });

  it('starts in the Areas of the save it came from, unless the suggestion has its own', () => {
    expect(suggestionSheet(suggestion, ['travel', 'fun']).areaIds).toEqual(['travel', 'fun']);
    expect(suggestionSheet({ ...suggestion, area_ids: ['school'] }, ['travel']).areaIds).toEqual(['school']);
    expect(suggestionSheet({ ...suggestion, source_item_id: null }, []).areaIds).toEqual([]);
  });

  it('Add writes the changed title and day onto the suggestion itself and makes it a reminder', () => {
    const changed = setTime(setDay(setTitle(suggestionSheet(suggestion, ['travel']), 'Book the counter', null), '2026-12-30'), '09:00');
    // The words are the person's own: a date in them is not read as an instruction.
    const payload = toPayload(changed, null, TODAY);
    expect(payload).toEqual({ title: 'Book the counter', due_date: '2026-12-30', due_time: '09:00', repeat_rule: null, flagged: false, area_ids: ['travel'], source_item_id: 'reel' });
    expect(suggestionWrite(payload)).toEqual({ title: 'Book the counter', due_date: '2026-12-30', due_time: '09:00', repeat_rule: null, flagged: false, status: 'open', snoozed_until: null });
  });

  it('Add with nothing changed writes what Scribe suggested, as an open reminder', () => {
    const payload = toPayload(suggestionSheet(suggestion, []), null, TODAY);
    expect(suggestionWrite(payload)).toMatchObject({ title: 'Book the counter for Jan 4', due_date: '2026-12-27', due_time: '10:00', status: 'open' });
  });
});

describe('Add on a suggestion that may have been taken back (M12 with M13)', () => {
  // M13: a suggestion is made again or dropped when its save is moved or read with a new note,
  // also while its card or its sheet is open. The write names the row, so no row means it is gone.
  it('is added when the write changed the row', () => {
    expect(acceptOutcome({ error: null, data: [{ id: 'r1' }] })).toBe('added');
  });

  it('is gone, not added, when no row was there to change', () => {
    expect(acceptOutcome({ error: null, data: [] })).toBe('gone');
    expect(acceptOutcome({ error: null, data: null })).toBe('gone');
  });

  it('is failed when the server refused or was not reached', () => {
    expect(acceptOutcome({ error: { message: 'offline' }, data: null })).toBe('failed');
  });

  it('says which it was: one that is gone cannot be tried again', () => {
    expect(acceptFailure(true)).toBe('That reminder no longer fits where this save is.');
    expect(acceptFailure(false)).toBe('Couldn’t add the reminder. Try again.');
  });
});
