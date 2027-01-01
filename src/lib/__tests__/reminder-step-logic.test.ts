// The Reminder tile (M18): say a reminder, and it is set. What the step decides, without a phone.
import type { SpokenReminder } from '@scribe/shared/capture';
import type { ReminderRow } from '@scribe/shared/reminders';
import { describe, expect, it } from 'vitest';

import {
  asRows,
  canSet,
  cardReminders,
  cardTitle,
  E2E_REMINDER_PHRASE,
  endAction,
  joinHeard,
  NONE_FOUND,
  outcomeNote,
  SET_FAILED,
  reminderLine,
  removedToast,
  silenceFor,
  spokenOutcome,
} from '@/lib/reminder-step-logic';

const TODAY = '2027-01-01'; // a Friday
const gym: SpokenReminder = { id: 'r1', title: 'Go to the gym', due_date: '2027-01-02', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA' };
const mom: SpokenReminder = { id: 'r2', title: 'Call mom', due_date: '2027-01-03', due_time: '18:00', repeat_rule: null };

describe('the field', () => {
  it('can be set once something is in it, and not past what one request carries', () => {
    expect(canSet('')).toBe(false);
    expect(canSet('  \n ')).toBe(false);
    expect(canSet('buy milk')).toBe(true);
    expect(canSet('x'.repeat(1000))).toBe(true);
    expect(canSet('x'.repeat(1001))).toBe(false);
  });

  it('keeps what was typed before and adds what is heard after it', () => {
    expect(joinHeard('', 'gym every day')).toBe('gym every day');
    expect(joinHeard('call mom', 'at 6')).toBe('call mom at 6');
    expect(joinHeard(' call mom ', '')).toBe('call mom');
  });
});

describe('when listening ends', () => {
  it('sends what was said once the person stops talking or taps Set reminder', () => {
    expect(endAction('send', 'buy milk')).toBe('send');
    // The phone stopped listening by itself.
    expect(endAction(null, 'buy milk')).toBe('send');
  });

  it('brings up the keyboard when nothing was heard', () => {
    expect(endAction('send', '')).toBe('focus');
    expect(endAction(null, '  ')).toBe('focus');
  });

  it('stays, for the person to fix words, when they stopped it with the mic or started typing', () => {
    expect(endAction('pause', 'buy milk')).toBe('stay');
    expect(endAction('pause', '')).toBe('stay');
  });

  it('waits a little longer in the screen tests, so a flow can start typing first', () => {
    expect(silenceFor(false)).toBe(2000);
    // Long enough for a flow's optional tap on iOS's "Open in Scribe?" (several seconds when it
    // does not come) and the taps after it, before what the test build "heard" is sent.
    expect(silenceFor(true)).toBeGreaterThanOrEqual(15000);
    expect(E2E_REMINDER_PHRASE).toBe('gym every day except Sunday at 7am');
  });
});

describe('the answer', () => {
  it('made: the reminders, as they were stored', () => {
    expect(spokenOutcome({ ok: true, data: { found: true, reminders: [gym, mom] } })).toEqual({ kind: 'made', reminders: [gym, mom] });
  });

  it('none found: the words stay, with a line that says so', () => {
    expect(spokenOutcome({ ok: true, data: { found: false, reminders: [] } })).toEqual({ kind: 'none' });
    expect(spokenOutcome({ ok: true, data: { found: true, reminders: [] } })).toEqual({ kind: 'none' });
    expect(NONE_FOUND).toBe('Couldn’t find a reminder in that');
  });

  it('the day’s limit, and anything else that went wrong', () => {
    expect(spokenOutcome({ ok: false, status: 429, code: 'limit', limit: 'captures' })).toEqual({ kind: 'limit' });
    expect(spokenOutcome({ ok: false, status: null })).toEqual({ kind: 'failed' });
    expect(spokenOutcome({ ok: false, status: 503, code: 'try again' })).toEqual({ kind: 'failed' });
    expect(spokenOutcome({ ok: true, data: null as never })).toEqual({ kind: 'failed' });
  });
});

describe('the line under the field', () => {
  it('says why nothing was set, and nothing once something was', () => {
    expect(outcomeNote({ kind: 'none' })).toBe('Couldn’t find a reminder in that');
    expect(outcomeNote({ kind: 'limit' })).toBe('That’s today’s limit for captures. It resets at midnight.');
    expect(outcomeNote({ kind: 'failed' })).toBe(SET_FAILED);
    expect(outcomeNote({ kind: 'made', reminders: [gym] })).toBeNull();
  });
});

describe('the card', () => {
  it('says how many were set', () => {
    expect(cardTitle(1)).toBe('Reminder set');
    expect(cardTitle(2)).toBe('2 reminders set');
  });

  it('reads each as its row does: the day, the time and the repeat', () => {
    expect(reminderLine(gym, TODAY)).toBe('Tomorrow, 7:00 AM · Weekly on Mon, Tue, Wed, Thu, Fri, Sat');
    expect(reminderLine(mom, TODAY)).toBe('Sun, Jan 3, 6:00 PM');
    expect(reminderLine({ due_date: TODAY, due_time: '12:00', repeat_rule: 'FREQ=DAILY' }, TODAY)).toBe('Today, 12:00 PM · Daily');
  });

  it('shows a reminder as it is now, once it was changed with Edit', () => {
    const edited = { ...asRows([mom], '2027-01-01T03:00:00.000Z')[0], title: 'Call mom and dad', due_time: '19:00' };
    expect(cardReminders([gym, mom], [edited])).toEqual([gym, { ...mom, title: 'Call mom and dad', due_time: '19:00' }]);
  });

  it('Undo takes every one of them away, in one toast', () => {
    expect(removedToast(1)).toBe('Reminder removed');
    expect(removedToast(3)).toBe('3 reminders removed');
  });
});

describe('the Reminders tab', () => {
  it('has them at once, as open reminders made by speaking', () => {
    const rows: ReminderRow[] = asRows([gym, mom], '2027-01-01T03:00:00.000Z');
    expect(rows).toEqual([
      { ...gym, flagged: false, status: 'open', source_item_id: null, created_via: 'spoken', completed_at: null, snoozed_until: null, created_at: '2027-01-01T03:00:00.000Z', area_ids: [], goal_id: null },
      { ...mom, flagged: false, status: 'open', source_item_id: null, created_via: 'spoken', completed_at: null, snoozed_until: null, created_at: '2027-01-01T03:00:00.000Z', area_ids: [], goal_id: null },
    ]);
  });
});
