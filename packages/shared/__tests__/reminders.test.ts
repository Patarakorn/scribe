import { describe, expect, it } from 'vitest';

import {
  addedToast,
  advanceDate,
  alertBody,
  buildRule,
  dateLine,
  dayLabel,
  diffAlerts,
  isOverdue,
  listFor,
  nextOccurrence,
  parseRule,
  partOfDay,
  planAlerts,
  repeatText,
  suggestionAddedToast,
  suggestionText,
  tileCounts,
  toastView,
  type ReminderRow,
} from '../src/reminders';

// The design's "today": Sunday, December 20, 2026.
const TODAY = '2026-12-20';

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
  created_at: `2026-12-01T00:00:${String(seq).padStart(2, '0')}Z`,
  area_ids: [],
  ...patch,
});

describe('repeat rules', () => {
  it('writes the three kinds as RRULE text', () => {
    expect(buildRule(null)).toBeNull();
    expect(buildRule({ freq: 'daily' })).toBe('FREQ=DAILY');
    expect(buildRule({ freq: 'weekly', weekdays: [3, 0] })).toBe('FREQ=WEEKLY;BYDAY=MO,TH');
    expect(buildRule({ freq: 'weekly', weekdays: [] })).toBe('FREQ=WEEKLY');
    expect(buildRule({ freq: 'monthly', monthDay: 31 })).toBe('FREQ=MONTHLY;BYMONTHDAY=31');
  });

  it('reads them back, and reads anything else as no repeat', () => {
    expect(parseRule('FREQ=DAILY')).toEqual({ freq: 'daily' });
    expect(parseRule('FREQ=WEEKLY;BYDAY=MO,TH')).toEqual({ freq: 'weekly', weekdays: [0, 3] });
    expect(parseRule('RRULE:FREQ=WEEKLY;BYDAY=SU')).toEqual({ freq: 'weekly', weekdays: [6] });
    expect(parseRule('FREQ=WEEKLY')).toEqual({ freq: 'weekly', weekdays: [] });
    expect(parseRule('FREQ=MONTHLY;BYMONTHDAY=15')).toEqual({ freq: 'monthly', monthDay: 15 });
    expect(parseRule('FREQ=MONTHLY')).toEqual({ freq: 'monthly', monthDay: null });
    expect(parseRule(null)).toBeNull();
    expect(parseRule('FREQ=YEARLY')).toBeNull();
    expect(parseRule('nonsense')).toBeNull();
  });

  it('describes a repeat the way the row does', () => {
    expect(repeatText(null)).toBe('');
    expect(repeatText('FREQ=DAILY')).toBe(' · Daily');
    expect(repeatText('FREQ=WEEKLY;BYDAY=TH,MO')).toBe(' · Weekly on Mon, Thu');
    expect(repeatText('FREQ=WEEKLY')).toBe(' · Weekly');
    expect(repeatText('FREQ=MONTHLY;BYMONTHDAY=3')).toBe(' · Monthly');
  });
});

describe('the next occurrence', () => {
  it('daily is the next day, across a year end', () => {
    expect(nextOccurrence('FREQ=DAILY', '2026-12-31')).toBe('2027-01-01');
  });

  it('weekly on chosen days goes to the next chosen day', () => {
    // Dec 21, 2026 is a Monday.
    expect(nextOccurrence('FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-21')).toBe('2026-12-24');
    expect(nextOccurrence('FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-24')).toBe('2026-12-28');
    expect(nextOccurrence('FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-22')).toBe('2026-12-24');
  });

  it('weekly with no days keeps the weekday of the date', () => {
    expect(nextOccurrence('FREQ=WEEKLY', '2026-12-21')).toBe('2026-12-28');
  });

  it('monthly keeps its day and falls back to the month end when the month is short', () => {
    expect(nextOccurrence('FREQ=MONTHLY;BYMONTHDAY=15', '2026-12-15')).toBe('2027-01-15');
    expect(nextOccurrence('FREQ=MONTHLY;BYMONTHDAY=31', '2027-01-31')).toBe('2027-02-28');
    expect(nextOccurrence('FREQ=MONTHLY;BYMONTHDAY=31', '2027-02-28')).toBe('2027-03-31');
    // With no day in the rule, the date's own day is used.
    expect(nextOccurrence('FREQ=MONTHLY', '2026-12-20')).toBe('2027-01-20');
  });

  it('nothing repeats without a rule', () => {
    expect(nextOccurrence(null, TODAY)).toBeNull();
    expect(nextOccurrence('FREQ=YEARLY', TODAY)).toBeNull();
  });

  it('completing moves a repeat past its own date and never back before today', () => {
    // Done on its day.
    expect(advanceDate('FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-21', '2026-12-21')).toBe('2026-12-24');
    // Done a day early.
    expect(advanceDate('FREQ=WEEKLY;BYDAY=MO,TH', '2026-12-21', '2026-12-20')).toBe('2026-12-24');
    // Three weeks late: the next one that is not already behind.
    expect(advanceDate('FREQ=WEEKLY;BYDAY=MO', '2026-12-07', '2026-12-26')).toBe('2026-12-28');
    // Late, on a day it is due again: that day is the next one.
    expect(advanceDate('FREQ=WEEKLY;BYDAY=MO', '2026-12-07', '2026-12-28')).toBe('2026-12-28');
    expect(advanceDate('FREQ=DAILY', '2026-12-10', '2026-12-20')).toBe('2026-12-20');
    expect(advanceDate(null, '2026-12-10', '2026-12-20')).toBeNull();
  });
});

describe('labels', () => {
  it('names a day against today', () => {
    expect(dayLabel(TODAY, TODAY)).toBe('Today');
    expect(dayLabel('2026-12-21', TODAY)).toBe('Tomorrow');
    expect(dayLabel('2026-12-26', TODAY)).toBe('Sat, Dec 26');
  });

  it('sorts a time into the part of the day', () => {
    expect(partOfDay(null)).toBe('Morning');
    expect(partOfDay('10:00')).toBe('Morning');
    expect(partOfDay('12:00:00')).toBe('Afternoon');
    expect(partOfDay('16:30')).toBe('Afternoon');
    expect(partOfDay('17:00')).toBe('Tonight');
    expect(partOfDay('23:59')).toBe('Tonight');
  });

  it('writes the date line of a row', () => {
    expect(dateLine(row({ due_date: '2026-12-20', due_time: '16:30:00' }))).toBe('12/20/26, 4:30 PM');
    expect(dateLine(row({ due_date: '2026-12-17' }))).toBe('12/17/26');
    expect(dateLine(row({ due_date: '2027-01-04', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH' }))).toBe('1/4/27, 7:00 AM · Weekly on Mon, Thu');
    expect(dateLine(row({ due_date: null }))).toBe('');
  });

  it('is overdue once its day is behind, unless done or snoozed past now', () => {
    const now = Date.parse('2026-12-20T15:00:00Z');
    expect(isOverdue(row({ due_date: '2026-12-17' }), TODAY, now)).toBe(true);
    expect(isOverdue(row({ due_date: TODAY, due_time: '08:00' }), TODAY, now)).toBe(false);
    expect(isOverdue(row({ due_date: '2026-12-17', status: 'done' }), TODAY, now)).toBe(false);
    expect(isOverdue(row({ due_date: '2026-12-17', snoozed_until: '2026-12-20T16:00:00Z' }), TODAY, now)).toBe(false);
    expect(isOverdue(row({ due_date: '2026-12-17', snoozed_until: '2026-12-20T14:00:00Z' }), TODAY, now)).toBe(true);
    expect(isOverdue(row({ due_date: null }), TODAY, now)).toBe(false);
  });

  it('writes the toast after adding, and where View goes', () => {
    expect(addedToast('2026-12-26', '09:00', TODAY)).toBe('Added · Sat, Dec 26, 9:00 AM');
    expect(addedToast(TODAY, null, TODAY)).toBe('Added · Today');
    expect(addedToast('2026-12-21', '20:00:00', TODAY)).toBe('Added · Tomorrow, 8:00 PM');
    expect(addedToast(null, null, TODAY)).toBe('Added');
    expect(toastView('2026-12-26', TODAY)).toBe('scheduled');
    expect(toastView(TODAY, TODAY)).toBe('today');
    expect(toastView('2026-12-01', TODAY)).toBe('today');
    expect(toastView(null, TODAY)).toBe('all');
  });

  it('writes a suggestion card and its toast', () => {
    expect(suggestionText('Buy groceries', 'screenshot', '2026-12-26', TODAY)).toBe('Buy groceries from your screenshot, Saturday?');
    expect(suggestionText('Hot pot Saturday', null, '2026-12-26', TODAY)).toBe('Hot pot Saturday, Saturday?');
    expect(suggestionText('Buy groceries', 'screenshot', TODAY, TODAY)).toBe('Buy groceries from your screenshot, today?');
    expect(suggestionText('Buy groceries', 'screenshot', '2026-12-21', TODAY)).toBe('Buy groceries from your screenshot, tomorrow?');
    expect(suggestionText('Winter concert', 'photo', '2027-01-15', TODAY)).toBe('Winter concert from your photo, Jan 15?');
    expect(suggestionText('Call home', 'note', null, TODAY)).toBe('Call home from your note?');
    expect(suggestionAddedToast('2026-12-26', '09:00', TODAY)).toBe('Added for Saturday, 9:00 AM');
    expect(suggestionAddedToast(TODAY, null, TODAY)).toBe('Added for today');
    expect(suggestionAddedToast('2027-01-15', '18:00', TODAY)).toBe('Added for Jan 15, 6:00 PM');
    expect(suggestionAddedToast(null, null, TODAY)).toBe('Added');
  });

  it('writes the body of an alert, naming where the reminder came from', () => {
    // The board's and the PRD's own line: a list that came from a screenshot is a note that was screenshotted.
    expect(alertBody('18:00', { noun: 'screenshot', savedOn: 'Dec 18', items: 8, list: true })).toBe('Due at 6:00 PM. Eight items from the note you screenshotted on Dec 18.');
    expect(alertBody('18:00', { noun: 'screenshot', savedOn: 'Dec 18', items: 0 })).toBe('Due at 6:00 PM. From the screenshot you saved on Dec 18.');
    expect(alertBody('16:30:00', { noun: 'reel', savedOn: 'Dec 9', items: 0 })).toBe('Due at 4:30 PM. From the reel you saved on Dec 9.');
    expect(alertBody('09:00', { noun: 'note', savedOn: 'Dec 1', items: 1 })).toBe('Due at 9:00 AM. One item from the note you saved on Dec 1.');
    expect(alertBody('09:00', { noun: 'document', savedOn: 'Dec 1', items: 14 })).toBe('Due at 9:00 AM. 14 items from the document you saved on Dec 1.');
    expect(alertBody('07:00', null)).toBe('Due at 7:00 AM.');
    expect(alertBody(null, null)).toBe('Due today.');
    expect(alertBody(null, { noun: 'reel', savedOn: 'Dec 9', items: 0 })).toBe('Due today. From the reel you saved on Dec 9.');
  });
});

describe('tiles and lists', () => {
  // The design's nine reminders.
  const design = () => [
    row({ id: 'r1', title: 'Return library books', due_date: '2026-12-17', area_ids: ['school'] }),
    row({ id: 'r2', title: 'Review the PM interview guide', due_time: '10:00', area_ids: ['career'], source_item_id: 'pm' }),
    row({ id: 'r3', title: 'Push day, 25 minutes', due_time: '16:30', area_ids: ['sports'], source_item_id: 'workout' }),
    row({ id: 'r4', title: 'Finish the agent harness talk', due_time: '20:00', area_ids: ['building'] }),
    row({ id: 'r5', title: 'Submit problem set 9', due_date: '2026-12-21', due_time: '23:59', flagged: true, area_ids: ['school'] }),
    row({ id: 'r6', title: 'Book the yakitori counter for Jan 4', due_date: '2026-12-23', flagged: true, area_ids: ['travel', 'fun'] }),
    row({ id: 'r7', title: 'Renew passport photos', due_date: '2026-12-28', area_ids: ['travel'] }),
    row({ id: 'r8', title: 'Pick up basketball shoes', due_date: '2026-12-18', status: 'done', completed_at: '2026-12-18T10:00:00Z', area_ids: ['sports'] }),
    row({ id: 'r9', title: 'Reply to the recruiter', due_date: '2026-12-19', status: 'done', completed_at: '2026-12-19T10:00:00Z', area_ids: ['career'] }),
  ];
  const ids = (rows: ReminderRow[]) => rows.map((entry) => entry.id);

  it('counts what each tile shows', () => {
    expect(tileCounts(design(), TODAY)).toEqual({ today: 4, scheduled: 7, all: 7, flagged: 2, completed: 2 });
  });

  it('leaves suggestions, dismissed ones and undated ones out of the right counts', () => {
    const rows = [...design(), row({ status: 'suggested' }), row({ status: 'dismissed' }), row({ due_date: null })];
    expect(tileCounts(rows, TODAY)).toEqual({ today: 4, scheduled: 7, all: 8, flagged: 2, completed: 2 });
  });

  it('groups Today by the part of the day, with what is overdue', () => {
    const list = listFor('today', design(), TODAY);
    expect(list.title).toBe('Today');
    expect(list.sub).toBe('Sunday, December 20');
    expect(list.groups.map((group) => [group.label, ids(group.rows)])).toEqual([
      ['Morning', ['r1', 'r2']],
      ['Afternoon', ['r3']],
      ['Tonight', ['r4']],
    ]);
    expect(list.empty).toBe(false);
  });

  it('groups Scheduled by overdue, today and upcoming', () => {
    const list = listFor('scheduled', design(), TODAY);
    expect(list.sub).toBe('7 with a date');
    expect(list.groups.map((group) => [group.label, ids(group.rows)])).toEqual([
      ['Overdue', ['r1']],
      ['Today', ['r2', 'r3', 'r4']],
      ['Upcoming', ['r5', 'r6', 'r7']],
    ]);
  });

  it('lists All, Flagged and Completed without labels', () => {
    const all = listFor('all', [...design(), row({ id: 'undated', due_date: null })], TODAY);
    expect(all.sub).toBe('8 open');
    expect(all.groups).toHaveLength(1);
    expect(all.groups[0].label).toBe('');
    expect(ids(all.groups[0].rows)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'undated']);

    const flagged = listFor('flagged', design(), TODAY);
    expect(flagged.sub).toBe('2 flagged');
    expect(ids(flagged.groups[0].rows)).toEqual(['r5', 'r6']);

    const completed = listFor('completed', design(), TODAY);
    expect(completed.title).toBe('Completed');
    expect(completed.sub).toBe('2 done');
    // Most recently finished first.
    expect(ids(completed.groups[0].rows)).toEqual(['r9', 'r8']);
  });

  it('lists one Area', () => {
    const list = listFor('area-travel', design(), TODAY, '✈️ Travel');
    expect(list.title).toBe('✈️ Travel');
    expect(list.sub).toBe('2 open');
    expect(ids(list.groups[0].rows)).toEqual(['r6', 'r7']);
  });

  it('says so when a list has nothing', () => {
    const list = listFor('flagged', [], TODAY);
    expect(list.empty).toBe(true);
    expect(list.sub).toBe('0 flagged');
    expect(listFor('today', [], TODAY).groups).toEqual([]);
  });
});

describe('alerts', () => {
  const zone = 'America/New_York';
  // Noon in New York on the design's today.
  const now = Date.parse('2026-12-20T17:00:00Z');
  const options = { now, timeZone: zone, today: TODAY, alertsOn: true };
  const at = (iso: string) => Date.parse(iso);

  it('plans one alert at the due time, in the person’s own zone', () => {
    const [alert, ...rest] = planAlerts([row({ id: 'a', title: 'Push day', due_time: '16:30' })], {}, options);
    expect(rest).toEqual([]);
    expect(alert.at).toBe(at('2026-12-20T21:30:00Z'));
    expect(alert.reminderId).toBe('a');
    expect(alert.title).toBe('Push day');
    expect(alert.body).toBe('Due at 4:30 PM.');
    expect(alert.kind).toBe('plain');
    expect(alert.id.startsWith('rem:a:')).toBe(true);
  });

  it('a reminder with a day and no time alerts at nine in the morning', () => {
    const [alert] = planAlerts([row({ due_date: '2026-12-21' })], {}, options);
    expect(alert.at).toBe(at('2026-12-21T14:00:00Z'));
    expect(alert.body).toBe('Due today.');
  });

  it('names the save and offers to open it', () => {
    const sources = { groceries: { noun: 'screenshot', savedOn: 'Dec 18', items: 8, list: true }, reel: { noun: 'reel', savedOn: 'Dec 9', items: 0, list: false } };
    const planned = planAlerts(
      [row({ id: 'a', due_time: '18:00', source_item_id: 'groceries' }), row({ id: 'b', due_time: '19:00', source_item_id: 'reel' }), row({ id: 'c', due_time: '20:00', source_item_id: 'gone' })],
      sources,
      options,
    );
    expect(planned.map((alert) => [alert.kind, alert.itemId, alert.body])).toEqual([
      ['list', 'groceries', 'Due at 6:00 PM. Eight items from the note you screenshotted on Dec 18.'],
      ['save', 'reel', 'Due at 7:00 PM. From the reel you saved on Dec 9.'],
      ['plain', null, 'Due at 8:00 PM.'],
    ]);
  });

  it('plans nothing for what is past, done, suggested, undated, or when alerts are off', () => {
    const rows = [
      row({ due_time: '09:00' }),
      row({ due_date: '2026-12-17' }),
      row({ due_time: '18:00', status: 'done' }),
      row({ due_time: '18:00', status: 'suggested' }),
      row({ due_date: null }),
    ];
    expect(planAlerts(rows, {}, options)).toEqual([]);
    expect(planAlerts([row({ due_time: '18:00' })], {}, { ...options, alertsOn: false })).toEqual([]);
  });

  it('a snooze alerts again at its own time', () => {
    const planned = planAlerts([row({ id: 'a', due_time: '09:00', snoozed_until: '2026-12-20T18:00:00Z' })], {}, options);
    expect(planned.map((alert) => alert.at)).toEqual([at('2026-12-20T18:00:00Z')]);
    // A snooze that has passed plans nothing more.
    expect(planAlerts([row({ due_time: '09:00', snoozed_until: '2026-12-20T16:00:00Z' })], {}, options)).toEqual([]);
  });

  it('plans the next four times of a repeat', () => {
    const planned = planAlerts([row({ id: 'a', due_date: '2026-12-21', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TH' })], {}, options);
    expect(planned.map((alert) => new Date(alert.at).toISOString())).toEqual([
      '2026-12-21T12:00:00.000Z',
      '2026-12-24T12:00:00.000Z',
      '2026-12-28T12:00:00.000Z',
      '2026-12-31T12:00:00.000Z',
    ]);
  });

  it('a repeat whose own time today has passed still plans the ones ahead', () => {
    const planned = planAlerts([row({ due_time: '09:00', repeat_rule: 'FREQ=DAILY' })], {}, options);
    expect(planned.map((alert) => new Date(alert.at).toISOString().slice(0, 10))).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
  });

  it('keeps the nearest sixty', () => {
    const rows = Array.from({ length: 70 }, (_, index) => row({ id: `n${index}`, due_date: '2026-12-22', due_time: `${String(10 + Math.floor(index / 6)).padStart(2, '0')}:${String((index % 6) * 10).padStart(2, '0')}` }));
    const planned = planAlerts([...rows].reverse(), {}, options);
    expect(planned).toHaveLength(60);
    expect(planned[0].reminderId).toBe('n0');
    expect(planned[59].reminderId).toBe('n59');
    expect(planAlerts(rows, {}, { ...options, limit: 5 })).toHaveLength(5);
  });

  it('follows clock changes', () => {
    // New York moves its clocks forward on March 14, 2027.
    const [alert] = planAlerts([row({ due_date: '2027-03-14', due_time: '09:00' })], {}, options);
    expect(new Date(alert.at).toISOString()).toBe('2027-03-14T13:00:00.000Z');
  });

  it('changes only what differs from what is already scheduled', () => {
    const planned = planAlerts([row({ id: 'a', due_time: '18:00' }), row({ id: 'b', due_time: '19:00' })], {}, options);
    const [first, second] = planned;
    expect(diffAlerts(planned, [])).toEqual({ cancel: [], add: planned });
    expect(diffAlerts(planned, [first.id, second.id])).toEqual({ cancel: [], add: [] });
    expect(diffAlerts([second], [first.id, second.id, 'sample'])).toEqual({ cancel: [first.id], add: [] });
    // A new title is a new alert.
    const renamed = planAlerts([row({ id: 'a', title: 'Renamed', due_time: '18:00' })], {}, options);
    expect(renamed[0].id).not.toBe(first.id);
    expect(diffAlerts(renamed, [first.id])).toEqual({ cancel: [first.id], add: renamed });
  });
});
