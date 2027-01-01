import { describe, expect, it } from 'vitest';

import {
  draftToRow,
  MAX_SPOKEN_REMINDERS,
  nextSensibleTime,
  normalizeDraft,
  normalizeDrafts,
  REMINDER_DRAFT_JSON_SCHEMA,
  repeatFrom,
  SPOKEN_REMINDERS_JSON_SCHEMA,
} from '../src/reminder-draft';

// Friday 1 Jan 2027. Bangkok is UTC+7 all year.
const tz = 'Asia/Bangkok';
const at = (local: string) => new Date(`${local}+07:00`);

describe('normalizeDraft', () => {
  it('keeps a whole draft', () => {
    expect(normalizeDraft({ title: ' Go to the gym ', due_date: '2027-01-02', due_time: '07:00', repeat: { every: 'week', weekdays: ['MO', 'SA', 'TU'] } })).toEqual({
      title: 'Go to the gym',
      due_date: '2027-01-02',
      due_time: '07:00',
      repeat: { every: 'week', weekdays: ['MO', 'TU', 'SA'] },
    });
  });

  it('nulls what is not a day, a time or a repeat', () => {
    expect(normalizeDraft({ title: 'Call mom', due_date: 'Sunday', due_time: '6pm', repeat: { every: 'fortnight' } })).toEqual({ title: 'Call mom', due_date: null, due_time: null, repeat: null });
    expect(normalizeDraft({ title: 'X', due_date: null, due_time: null, repeat: { every: 'week', weekdays: ['XX'] } })?.repeat).toEqual({ every: 'week', weekdays: null });
  });

  it('refuses a draft without a title', () => {
    expect(normalizeDraft({ title: '  ', due_date: null, due_time: null, repeat: null })).toBeNull();
    expect(normalizeDraft(null)).toBeNull();
    expect(normalizeDraft('remind me')).toBeNull();
  });

  it('reads a list, capped', () => {
    const many = Array.from({ length: 9 }, (_, index) => ({ title: `R${index}`, due_date: null, due_time: null, repeat: null }));
    expect(normalizeDrafts({ reminders: many })).toHaveLength(MAX_SPOKEN_REMINDERS);
    expect(normalizeDrafts({ reminders: [{ title: '' }, { title: 'Pay rent' }] }).map((draft) => draft.title)).toEqual(['Pay rent']);
    expect(normalizeDrafts('nope')).toEqual([]);
  });
});

describe('the JSON schemas are strict', () => {
  it('requires every key, allows none extra', () => {
    const inner = SPOKEN_REMINDERS_JSON_SCHEMA.properties.reminders.items;
    expect(inner.required).toEqual(['title', 'due_date', 'due_time', 'repeat']);
    expect(inner.additionalProperties).toBe(false);
    expect(REMINDER_DRAFT_JSON_SCHEMA.type).toEqual(['object', 'null']);
    expect(REMINDER_DRAFT_JSON_SCHEMA.properties.repeat.required).toEqual(['every', 'weekdays']);
  });
});

describe('repeatFrom', () => {
  it('starts a weekly repeat on its first chosen day', () => {
    // 1 Jan 2027 is a Friday; Monday to Saturday includes it.
    expect(repeatFrom({ every: 'week', weekdays: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'] }, '2027-01-01')).toEqual({ rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA', day: '2027-01-01' });
    expect(repeatFrom({ every: 'week', weekdays: ['MO'] }, '2027-01-01')).toEqual({ rule: 'FREQ=WEEKLY;BYDAY=MO', day: '2027-01-04' });
    expect(repeatFrom({ every: 'week', weekdays: null }, '2027-01-01')).toEqual({ rule: 'FREQ=WEEKLY;BYDAY=FR', day: '2027-01-01' });
  });

  it('repeats daily and monthly from the day', () => {
    expect(repeatFrom({ every: 'day', weekdays: null }, '2027-01-01')).toEqual({ rule: 'FREQ=DAILY', day: '2027-01-01' });
    expect(repeatFrom({ every: 'month', weekdays: null }, '2027-01-15')).toEqual({ rule: 'FREQ=MONTHLY;BYMONTHDAY=15', day: '2027-01-15' });
  });
});

describe('nextSensibleTime', () => {
  it('is about two hours on, on the hour, before five in the afternoon', () => {
    expect(nextSensibleTime(at('2027-01-01T10:20:00'), tz)).toEqual({ due_date: '2027-01-01', due_time: '13:00' });
    expect(nextSensibleTime(at('2027-01-01T16:59:00'), tz)).toEqual({ due_date: '2027-01-01', due_time: '19:00' });
    expect(nextSensibleTime(at('2027-01-01T06:00:00'), tz)).toEqual({ due_date: '2027-01-01', due_time: '08:00' });
  });

  it('is tomorrow at nine from five on', () => {
    expect(nextSensibleTime(at('2027-01-01T17:00:00'), tz)).toEqual({ due_date: '2027-01-02', due_time: '09:00' });
    expect(nextSensibleTime(at('2027-01-01T23:50:00'), tz)).toEqual({ due_date: '2027-01-02', due_time: '09:00' });
  });
});

describe('draftToRow', () => {
  const now = at('2027-01-01T10:20:00');

  it('gym every day except Sunday at 7am', () => {
    expect(draftToRow({ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: { every: 'week', weekdays: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'] } }, now, tz)).toEqual({
      title: 'Go to the gym',
      due_date: '2027-01-02', // today's 07:00 has passed, Saturday is the next chosen day
      due_time: '07:00',
      repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA',
    });
  });

  it('nothing said: the next sensible time', () => {
    expect(draftToRow({ title: 'Buy milk', due_date: null, due_time: null, repeat: null }, now, tz)).toEqual({ title: 'Buy milk', due_date: '2027-01-01', due_time: '13:00', repeat_rule: null });
  });

  it('a day without a time is at nine', () => {
    expect(draftToRow({ title: 'Pay rent', due_date: '2027-02-01', due_time: null, repeat: null }, now, tz)).toMatchObject({ due_date: '2027-02-01', due_time: '09:00' });
  });

  it('a time without a day is today when still ahead, else tomorrow', () => {
    expect(draftToRow({ title: 'Call mom', due_date: null, due_time: '18:00', repeat: null }, now, tz)).toMatchObject({ due_date: '2027-01-01', due_time: '18:00' });
    expect(draftToRow({ title: 'Stretch', due_date: null, due_time: '08:00', repeat: null }, now, tz)).toMatchObject({ due_date: '2027-01-02', due_time: '08:00' });
  });

  it('a day already behind is read as no day', () => {
    expect(draftToRow({ title: 'Old', due_date: '2026-12-01', due_time: '10:00', repeat: null }, now, tz)).toMatchObject({ due_date: '2027-01-02', due_time: '10:00' });
  });

  it('a daily repeat with no time starts at the next sensible time', () => {
    expect(draftToRow({ title: 'Water plants', due_date: null, due_time: null, repeat: { every: 'day', weekdays: null } }, now, tz)).toEqual({ title: 'Water plants', due_date: '2027-01-01', due_time: '13:00', repeat_rule: 'FREQ=DAILY' });
  });
});
