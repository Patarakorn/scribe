import { describe, expect, it } from 'vitest';

import { parseReminder } from '@/lib/reminder-parse';

// Sunday, December 20, 2026, ten in the morning, on the phone's own clock.
const NOW = new Date(2026, 11, 20, 10, 0, 0);

describe('reading a day and a time out of a reminder as it is typed', () => {
  it('reads the board’s example', () => {
    expect(parseReminder('Call the ryokan Saturday 9am', NOW)).toEqual({ title: 'Call the ryokan', due_date: '2026-12-26', due_time: '09:00' });
  });

  it('reads a day with no time', () => {
    expect(parseReminder('Renew passport photos tomorrow', NOW)).toEqual({ title: 'Renew passport photos', due_date: '2026-12-21', due_time: null });
    expect(parseReminder('Return library books on Thursday', NOW)).toEqual({ title: 'Return library books', due_date: '2026-12-24', due_time: null });
  });

  it('reads a time with no day as today', () => {
    expect(parseReminder('Push day at 4:30pm', NOW)).toEqual({ title: 'Push day', due_date: '2026-12-20', due_time: '16:30' });
  });

  it('reads the parts of the day the way the design does', () => {
    expect(parseReminder('Buy groceries Saturday morning', NOW)).toEqual({ title: 'Buy groceries', due_date: '2026-12-26', due_time: '09:00' });
    expect(parseReminder('Study tomorrow afternoon', NOW)).toEqual({ title: 'Study', due_date: '2026-12-21', due_time: '14:00' });
    expect(parseReminder('Call mom this evening', NOW)).toEqual({ title: 'Call mom', due_date: '2026-12-20', due_time: '19:00' });
    expect(parseReminder('Finish the talk tonight', NOW)).toEqual({ title: 'Finish the talk', due_date: '2026-12-20', due_time: '20:00' });
  });

  it('a weekday is always the coming one', () => {
    // Today is a Sunday: "Sunday" is a week away.
    expect(parseReminder('Laundry Sunday', NOW)?.due_date).toBe('2026-12-27');
    expect(parseReminder('Dentist Monday 8am', NOW)).toEqual({ title: 'Dentist', due_date: '2026-12-21', due_time: '08:00' });
  });

  it('reads a written date', () => {
    expect(parseReminder('Book the yakitori counter Jan 4', NOW)).toEqual({ title: 'Book the yakitori counter', due_date: '2027-01-04', due_time: null });
  });

  it('finds nothing in a title with no date', () => {
    expect(parseReminder('Reply to the recruiter', NOW)).toBeNull();
    expect(parseReminder('   ', NOW)).toBeNull();
  });

  it('keeps the words when the date is all there is', () => {
    expect(parseReminder('Tomorrow', NOW)).toEqual({ title: 'Tomorrow', due_date: '2026-12-21', due_time: null });
  });
});
