import { describe, expect, it } from 'vitest';

import { dayBefore, eventDateLine, reminderLabels } from '../src/reminder-labels';

const today = '2026-12-24';

describe('reminderLabels (the three wordings of a suggested time)', () => {
  it('reads as the design does for today at six', () => {
    expect(reminderLabels({ due_date: today, due_time: '18:00' }, today)).toEqual({
      ask: 'Remind me today at 6 PM',
      set: 'Reminder set for today, 6:00 PM',
      short: 'Today 6 PM',
    });
  });

  it('keeps minutes when there are some', () => {
    expect(reminderLabels({ due_date: today, due_time: '09:30' }, today)).toEqual({
      ask: 'Remind me today at 9:30 AM',
      set: 'Reminder set for today, 9:30 AM',
      short: 'Today 9:30 AM',
    });
    expect(reminderLabels({ due_date: today, due_time: '00:00' }, today).short).toBe('Today 12 AM');
    expect(reminderLabels({ due_date: today, due_time: '12:00' }, today).short).toBe('Today 12 PM');
  });

  it('names tomorrow, and any later day by weekday and date', () => {
    expect(reminderLabels({ due_date: '2026-12-25', due_time: '10:00' }, today)).toEqual({
      ask: 'Remind me tomorrow at 10 AM',
      set: 'Reminder set for tomorrow, 10:00 AM',
      short: 'Tomorrow 10 AM',
    });
    expect(reminderLabels({ due_date: '2027-01-15', due_time: '18:00' }, today)).toEqual({
      ask: 'Remind me Fri, Jan 15 at 6 PM',
      set: 'Reminder set for Fri, Jan 15, 6:00 PM',
      short: 'Fri, Jan 15',
    });
  });

  it('leaves the time out when there is none', () => {
    expect(reminderLabels({ due_date: today, due_time: null }, today)).toEqual({ ask: 'Remind me today', set: 'Reminder set for today', short: 'Today' });
  });
});

describe('events', () => {
  it('writes the date line in the event’s own time zone', () => {
    expect(eventDateLine('2027-01-17T01:00:00.000Z', 'America/New_York')).toBe('Sat, Jan 16 · 8:00 PM');
    expect(eventDateLine('2027-01-16T20:00:00', null)).toBe('Sat, Jan 16 · 8:00 PM');
    expect(eventDateLine('2027-01-16', null)).toBe('Sat, Jan 16');
    expect(eventDateLine(null, null)).toBeNull();
    expect(eventDateLine('soon', null)).toBeNull();
  });

  it('suggests the day before at six in the evening', () => {
    expect(dayBefore('2027-01-17T01:00:00.000Z', 'America/New_York')).toEqual({ due_date: '2027-01-15', due_time: '18:00' });
    expect(dayBefore('2027-01-16T20:00:00', null)).toEqual({ due_date: '2027-01-15', due_time: '18:00' });
    expect(dayBefore(null, null)).toBeNull();
  });
});
