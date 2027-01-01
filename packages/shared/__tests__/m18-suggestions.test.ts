// M18, "fewer, sharper" suggestions: a suggested reminder is a draft with a repeat, the prompts say
// when one is wanted and when it is not, a suggestion that repeats a reminder the person has is
// dropped, and the stand-in model answers the new cases the same way.
import { describe, expect, it } from 'vitest';

import { fakeTriageRaw, fakeUnderstandRaw } from '../src/fake-ai';
import { languageRule } from '../src/language';
import { REMINDER_RULES, triagePrompt, understandPrompt } from '../src/prompts';
import { REMINDER_DRAFT_JSON_SCHEMA } from '../src/reminder-draft';
import { isDuplicateReminder, MAX_KNOWN_REMINDERS, reminderKey } from '../src/reminder-duplicates';
import { normalizeTriage, TRIAGE_JSON_SCHEMA, TriageResult } from '../src/triage';
import { normalizeUnderstand, UNDERSTAND_JSON_SCHEMA, UnderstandResult } from '../src/understand';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const FUN = { id: id(31), name: 'Fun', emoji: '🎈' };
const SPORTS = { id: id(32), name: 'Sports', emoji: '🏀' };
const AREAS = [FUN, SPORTS];
// Friday 1 Jan 2027.
const TODAY = '2027-01-01';
const text = (prompt: { content: { type: string; text?: string }[] }) => prompt.content.map((part) => part.text ?? '').join('\n');
const SIX_DAYS = { every: 'week', weekdays: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'] };

describe('isDuplicateReminder', () => {
  it('matches the same words whatever the case, punctuation or accents', () => {
    expect(isDuplicateReminder('Buy groceries', ['buy groceries.'])).toBe(true);
    expect(isDuplicateReminder('Book a table at Café Lune', ['book a table at cafe lune'])).toBe(true);
    expect(isDuplicateReminder('  RSVP to the winter concert! ', ['RSVP to the winter concert'])).toBe(true);
    expect(reminderKey('Café “Lune”, 7 PM')).toBe('cafe lune 7 pm');
  });

  it('matches a near paraphrase', () => {
    expect(isDuplicateReminder('Reserve Lune for Theo’s visit', ['Book a table at Lune before Theo visits'])).toBe(true);
    expect(isDuplicateReminder('Pick up groceries', ['Buy groceries'])).toBe(true);
    expect(isDuplicateReminder('Get groceries for hot pot', ['Buy groceries'])).toBe(true);
    expect(isDuplicateReminder('Remind me to call mom', ['Call mom'])).toBe(true);
    expect(isDuplicateReminder('Go to the gym', ['Gym every day except Sunday'])).toBe(true);
    expect(isDuplicateReminder('Pay the electricity bill', ['Pay electricity bill'])).toBe(true);
    expect(isDuplicateReminder('Buy grocery', ['Buy groceries'])).toBe(true);
  });

  it('keeps what is plainly something else', () => {
    expect(isDuplicateReminder('Call dad', ['Call mom'])).toBe(false);
    expect(isDuplicateReminder('Book a flight to Osaka', ['Book a hotel in Osaka for the trip', 'Buy groceries'])).toBe(false);
    expect(isDuplicateReminder('Cancel the gym membership', ['Gym'])).toBe(false);
    expect(isDuplicateReminder('Pay rent', ['Pay the electricity bill'])).toBe(false);
    expect(isDuplicateReminder('Go to the dentist', ['Go to the gym'])).toBe(false);
    expect(isDuplicateReminder('Submit the problem set', ['Submit the essay draft'])).toBe(false);
    expect(isDuplicateReminder('Buy groceries', [])).toBe(false);
  });

  it('compares Thai, written without spaces, by pairs of letters', () => {
    // "Book a table at Lune" and "Book a table at the Lune restaurant".
    expect(isDuplicateReminder('จองโต๊ะร้านลูน', ['จองโต๊ะที่ร้านลูน'])).toBe(true);
    expect(isDuplicateReminder('จองโต๊ะร้านลูน', ['จองโต๊ะร้านลูน'])).toBe(true);
    // "Go to the gym" and "Pay the rent".
    expect(isDuplicateReminder('ไปยิม', ['จ่ายค่าเช่า'])).toBe(false);
    // "Call mom" and "Buy a gift for mom".
    expect(isDuplicateReminder('โทรหาแม่', ['ซื้อของขวัญให้แม่'])).toBe(false);
  });

  it('shows the model no more than thirty', () => {
    expect(MAX_KNOWN_REMINDERS).toBe(30);
  });
});

describe('the suggested reminder is a draft with a repeat', () => {
  const raw = (reminder: unknown) => ({ kind: 'note', areas: [{ key: 'a2', confidence: 0.9 }], new_area: null, reminder });

  it('triage asks for the shared draft shape', () => {
    expect(TRIAGE_JSON_SCHEMA.properties.reminder).toBe(REMINDER_DRAFT_JSON_SCHEMA);
    expect(TRIAGE_JSON_SCHEMA.required).toContain('reminder');
  });

  it('triage keeps the repeat, and a reminder with none has null', () => {
    const result = normalizeTriage(raw({ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: SIX_DAYS }), AREAS)!;
    expect(result.reminder).toEqual({ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: SIX_DAYS });
    expect(TriageResult.safeParse(result).success).toBe(true);
    expect(normalizeTriage(raw({ title: 'Call mom', due_date: null, due_time: null }), AREAS)!.reminder).toEqual({ title: 'Call mom', due_date: null, due_time: null, repeat: null });
  });

  it('a triage stored before M18, with no repeat, still reads', () => {
    const stored = { kind: 'note', areas: [], new_area: { name: 'Hosting', emoji: '🍲' }, reminder: { title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' } };
    const parsed = TriageResult.safeParse(stored);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.reminder?.repeat).toBeNull();
  });

  it('the full read asks for the same shape and keeps the repeat', () => {
    expect(UNDERSTAND_JSON_SCHEMA.properties.reminder).toBe(REMINDER_DRAFT_JSON_SCHEMA);
    const result = normalizeUnderstand(
      { title: 'Gym plan', view: 'article', blocks: [], actionables: [], places: [], areas: ['a2'], new_area: null, goals: [], reminder: { title: 'Go to the gym', due_date: null, due_time: null, repeat: SIX_DAYS } },
      { type: 'recording', areas: AREAS, goals: [], turns: [] },
    )!;
    expect(result.reminder).toEqual({ title: 'Go to the gym', due_date: null, due_time: null, repeat: SIX_DAYS });
    expect(UnderstandResult.shape.reminder.safeParse(result.reminder).success).toBe(true);
  });
});

describe('what the prompts say about reminders', () => {
  const triage = (over: Record<string, unknown> = {}) =>
    triagePrompt({ type: 'note', text: 'A note', fileName: null, image: null, areas: AREAS, goals: [], corrections: [], today: TODAY, weekday: 'Friday', ...over });
  const understand = (over: Record<string, unknown> = {}) =>
    understandPrompt({ type: 'note', rawText: 'A note', contextNote: null, areas: AREAS, goals: [], today: TODAY, weekday: 'Friday', hasTurns: false, ...over });

  it('both prompts carry the same rules', () => {
    expect(triage().instructions).toContain(REMINDER_RULES);
    expect(understand().instructions).toContain(REMINDER_RULES);
    expect(understand({ type: 'recording', timed: true }).instructions).toContain(REMINDER_RULES);
  });

  it('suggest only a concrete action tied to a date, event, person or place, and most saves get none', () => {
    expect(REMINDER_RULES).toMatch(/concrete action/);
    expect(REMINDER_RULES).toMatch(/date, an event, a person or a place/);
    for (const verb of ['book', 'buy', 'call', 'RSVP', 'pay', 'deadline', 'event to attend']) expect(REMINDER_RULES).toContain(verb);
    expect(REMINDER_RULES).toMatch(/[Aa]t most one/);
    expect(REMINDER_RULES).toMatch(/null is the right answer for most saves/);
  });

  it('never for tips, calls to action, app feedback, screenshots of Scribe, wish lists or routines', () => {
    expect(REMINDER_RULES).toMatch(/tips, how-tos/);
    expect(REMINDER_RULES).toMatch(/educational/);
    expect(REMINDER_RULES).toMatch(/"comment X"/);
    expect(REMINDER_RULES).toMatch(/giveaways/);
    expect(REMINDER_RULES).toMatch(/feedback, bug reports, friction logs/);
    expect(REMINDER_RULES).toMatch(/software or an app the person is building/);
    expect(REMINDER_RULES).toMatch(/screenshot of Scribe itself/);
    expect(REMINDER_RULES).toMatch(/recommendation/);
    expect(REMINDER_RULES).toMatch(/workout plan/);
  });

  it('never one the person already has', () => {
    expect(REMINDER_RULES).toMatch(/Reminders the person already has/);
    expect(REMINDER_RULES).toMatch(/nearly the same/);
  });

  it('always a day, a sensible time of day, and a repeat when the save asks for one', () => {
    expect(REMINDER_RULES).toMatch(/from today/);
    expect(REMINDER_RULES).toContain('19:00');
    expect(REMINDER_RULES).toContain('09:00');
    expect(REMINDER_RULES).toMatch(/Scribe picks/);
    expect(REMINDER_RULES).toContain('"every":"day"');
    expect(REMINDER_RULES).toContain('"every":"week"');
    expect(REMINDER_RULES).toContain('"every":"month"');
    expect(REMINDER_RULES).toMatch(/except Sunday" is the other six days, MO to SA/);
  });

  it('a spoken request for a reminder is suggested as asked', () => {
    expect(REMINDER_RULES).toMatch(/asks to be reminded/);
  });

  it('goals still steer the write-up, but within the reminder rules', () => {
    const goals = understand().instructions;
    expect(goals).not.toContain('suggest a reminder more readily');
    expect(goals).toMatch(/goal[^\n]*within the reminder rules/);
  });

  it('the person’s own reminders are listed, one line each, at most thirty', () => {
    const mine = ['Buy groceries', 'Call mom\nabout Sunday', ...Array.from({ length: 40 }, (_, index) => `Reminder ${index}`)];
    for (const prompt of [triage({ reminders: mine }), understand({ reminders: mine })]) {
      const said = text(prompt);
      expect(said).toContain('Reminders the person already has:\n- Buy groceries\n- Call mom about Sunday\n');
      expect(said).toContain(`- Reminder ${MAX_KNOWN_REMINDERS - 3}`);
      expect(said).not.toContain(`- Reminder ${MAX_KNOWN_REMINDERS - 2}\n`);
    }
    expect(text(triage())).not.toContain('Reminders the person already has:');
    expect(text(understand({ reminders: [] }))).not.toContain('Reminders the person already has:');
  });

  it('keeps the language rule at the end', () => {
    expect(triage({ language: 'th' }).instructions.endsWith(languageRule('th'))).toBe(true);
    expect(understand({ language: 'th' }).instructions).toContain(languageRule('th'));
    expect(REMINDER_RULES).toMatch(/in the language the language rule names/);
  });
});

describe('the stand-in model', () => {
  const triaged = (textIn: string) => normalizeTriage(fakeTriageRaw({ type: 'note', text: textIn, areas: AREAS, today: TODAY }), AREAS)!;
  const read = (rawText: string, type: 'note' | 'reel' = 'note') =>
    normalizeUnderstand(fakeUnderstandRaw({ type, rawText, width: null, height: null, areas: AREAS, today: TODAY }), { type, areas: AREAS, goals: [], turns: [] })!;

  it('answers with a repeat, null when none is asked for', () => {
    const raw = fakeTriageRaw({ type: 'note', text: 'Hot pot Saturday: two broths.', areas: AREAS, today: TODAY }) as { reminder: Record<string, unknown> };
    expect(raw.reminder).toHaveProperty('repeat', null);
    const grocery = fakeTriageRaw({ type: 'screenshot', width: 900, height: 1948, areas: AREAS, today: TODAY }) as { reminder: Record<string, unknown> };
    expect(grocery.reminder).toEqual({ title: 'Buy groceries', due_date: '2027-01-02', due_time: '10:00', repeat: null });
  });

  it('suggests nothing for engagement bait', () => {
    expect(triaged('Hot pot Saturday recipe. Comment BROTH and I’ll send you the full list').reminder).toBeNull();
    expect(read('Hot pot Saturday recipe. Comment BROTH and I’ll send you the full list').reminder).toBeNull();
  });

  it('reads “every day except Sunday” as a weekly repeat, Monday to Saturday', () => {
    const said = 'Create a reminder to go to the gym every day except for Sunday, where it’s my rest day. Make it recurring.';
    expect(triaged(said).reminder).toEqual({ title: 'Go to the gym', due_date: null, due_time: null, repeat: SIX_DAYS });
    expect(read(said).reminder).toEqual({ title: 'Go to the gym', due_date: null, due_time: null, repeat: SIX_DAYS });
  });
});
