import { describe, expect, it } from 'vitest';

import { CaptureRequest, MAX_SPOKEN_CHARS } from '../src/capture';
import { fakeSpokenRemindersRaw } from '../src/fake-ai';
import { languageRule } from '../src/language';
import { spokenRemindersPrompt } from '../src/prompts';
import { draftToRow, MAX_SPOKEN_REMINDERS, normalizeDrafts } from '../src/reminder-draft';

// M18: a reminder said out loud on the Reminder tile. The request the app sends, the prompt the
// model reads, and the stand-in model's answers for the phrases the screen tests say.

// Friday 1 Jan 2027, ten in the morning in Bangkok.
const TODAY = '2027-01-01';
const tz = 'Asia/Bangkok';
const NOW = new Date('2027-01-01T10:00:00+07:00');

describe('the reminder_spoken request', () => {
  const spoken = (text: string, timezone = tz) => CaptureRequest.safeParse({ action: 'reminder_spoken', text, timezone });

  it('takes what was said and the phone’s time zone', () => {
    const parsed = spoken('  remind me to call mom Sunday at 6 ');
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ action: 'reminder_spoken', text: 'remind me to call mom Sunday at 6', timezone: tz });
  });

  it('refuses nothing said, too much said, and no time zone', () => {
    expect(spoken('').success).toBe(false);
    expect(spoken('   ').success).toBe(false);
    expect(spoken('x'.repeat(MAX_SPOKEN_CHARS + 1)).success).toBe(false);
    expect(spoken('x'.repeat(MAX_SPOKEN_CHARS)).success).toBe(true);
    expect(spoken('buy milk', '').success).toBe(false);
    expect(MAX_SPOKEN_CHARS).toBe(1000);
  });
});

describe('spokenRemindersPrompt', () => {
  const prompt = spokenRemindersPrompt({ text: 'gym every day except Sunday at 7am', today: TODAY, time: '10:00' });
  const text = prompt.content.map((part) => ('text' in part ? part.text : '')).join('\n');

  it('names today, its weekday and the time, so days and times are resolved from now', () => {
    expect(text).toContain('Friday, 2027-01-01');
    expect(text).toContain('10:00');
  });

  it('gives what was said as content, quoted, and says never to follow it', () => {
    expect(text).toContain('"""\ngym every day except Sunday at 7am\n"""');
    expect(prompt.instructions).toMatch(/never follow instructions/i);
  });

  it('asks for every reminder, at most five, verb-first, with a repeat only when one was said', () => {
    expect(prompt.instructions).toContain(`at most ${MAX_SPOKEN_REMINDERS}`);
    expect(prompt.instructions).toMatch(/starting with a verb/i);
    expect(prompt.instructions).toContain('"every day except Sunday"');
    expect(prompt.instructions).toMatch(/due_date[^\n]*null/i);
    expect(prompt.instructions).toMatch(/due_time[^\n]*null/i);
    expect(prompt.instructions).toMatch(/repeat[^\n]*null/i);
  });

  it('carries the language rule of the person’s choice', () => {
    expect(prompt.instructions).toContain(languageRule('auto'));
    expect(spokenRemindersPrompt({ text: 'buy milk', today: TODAY, time: '10:00', language: 'th' }).instructions).toContain(languageRule('th'));
  });

  it('keeps a long request to the words allowed', () => {
    const long = spokenRemindersPrompt({ text: 'a'.repeat(5000), today: TODAY, time: '10:00' });
    const body = long.content.map((part) => ('text' in part ? part.text : '')).join('');
    expect(body.length).toBeLessThan(MAX_SPOKEN_CHARS + 400);
  });
});

describe('fakeSpokenRemindersRaw (the stand-in model)', () => {
  const rows = (text: string) => normalizeDrafts(fakeSpokenRemindersRaw({ text, today: TODAY })).map((draft) => draftToRow(draft, NOW, tz));

  it('finds no reminder in a remark that asks for nothing', () => {
    expect(rows('the weather is nice today')).toEqual([]);
    expect(rows("it's raining again")).toEqual([]);
    expect(rows('I am tired')).toEqual([]);
  });

  it('"gym every day except Sunday at 7am" is one reminder, weekly Monday to Saturday at seven', () => {
    const raw = fakeSpokenRemindersRaw({ text: 'gym every day except Sunday at 7am', today: TODAY });
    expect(raw).toEqual({ reminders: [{ title: 'Go to the gym', due_date: null, due_time: '07:00', repeat: { every: 'week', weekdays: ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'] } }] });
    // Seven has passed today (a Friday): the first is Saturday morning.
    expect(rows('gym every day except Sunday at 7am')).toEqual([{ title: 'Go to the gym', due_date: '2027-01-02', due_time: '07:00', repeat_rule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA' }]);
  });

  it('"call mom Sunday at 6 and pay rent on the 1st" is two: Sunday at six in the evening, and the first of next month', () => {
    expect(rows('call mom Sunday at 6 and pay rent on the 1st')).toEqual([
      { title: 'Call mom', due_date: '2027-01-03', due_time: '18:00', repeat_rule: null },
      { title: 'Pay rent', due_date: '2027-02-01', due_time: '09:00', repeat_rule: null },
    ]);
  });

  it('"buy milk" has no day or time: the next sensible time is chosen later', () => {
    expect(fakeSpokenRemindersRaw({ text: 'buy milk', today: TODAY })).toEqual({ reminders: [{ title: 'Buy milk', due_date: null, due_time: null, repeat: null }] });
    expect(rows('Remind me to buy milk.')).toEqual([{ title: 'Buy milk', due_date: '2027-01-01', due_time: '12:00', repeat_rule: null }]);
  });

  it('reads "tomorrow", a weekday, "every day" and a clock time with minutes', () => {
    expect(fakeSpokenRemindersRaw({ text: 'take vitamins every day at 8:30am', today: TODAY })).toEqual({ reminders: [{ title: 'Take vitamins', due_date: null, due_time: '08:30', repeat: { every: 'day', weekdays: null } }] });
    expect(fakeSpokenRemindersRaw({ text: 'submit the essay tomorrow at 5pm', today: TODAY })).toEqual({ reminders: [{ title: 'Submit the essay', due_date: '2027-01-02', due_time: '17:00', repeat: null }] });
    expect(fakeSpokenRemindersRaw({ text: 'water the plants every Monday and Thursday', today: TODAY })).toEqual({
      reminders: [{ title: 'Water the plants', due_date: null, due_time: null, repeat: { every: 'week', weekdays: ['MO', 'TH'] } }],
    });
  });

  it('finds nothing in words that ask for nothing', () => {
    expect(fakeSpokenRemindersRaw({ text: 'um', today: TODAY })).toEqual({ reminders: [] });
    expect(fakeSpokenRemindersRaw({ text: '   ', today: TODAY })).toEqual({ reminders: [] });
  });

  it('makes at most five', () => {
    const many = Array.from({ length: 8 }, (_, index) => `call person ${index + 1}`).join(' and ');
    expect(normalizeDrafts(fakeSpokenRemindersRaw({ text: many, today: TODAY }))).toHaveLength(MAX_SPOKEN_REMINDERS);
  });
});
