// GENERATED from packages/shared/src/reminder-draft.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A reminder as a model writes it (M18): what was said or suggested, before it is a row. The
// spoken Reminder tile, triage, the full read and Ask all answer in this shape, so a repeat and the
// "next sensible time" mean the same everywhere. Pure, so it is tested without a model.
import { addDays, isDay, isTime, localDate } from './dates.ts';
import { buildRule, weekdayOf } from './reminders.ts';

export const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export type ByDay = (typeof BYDAY)[number];

export type DraftRepeat = { every: 'day' | 'week' | 'month'; weekdays: ByDay[] | null };
export type ReminderDraft = { title: string; due_date: string | null; due_time: string | null; repeat: DraftRepeat | null };

/** A row's fields, ready to insert: always a day and a time. */
export type DraftRow = { title: string; due_date: string; due_time: string; repeat_rule: string | null };

/** The most reminders one spoken request makes. */
export const MAX_SPOKEN_REMINDERS = 5;
export const MAX_TITLE = 200;
/** From this hour on, "no time said" means tomorrow morning. */
const EVENING_HOUR = 17;
const MORNING = '09:00';

const nullable = (type: string) => ({ type: [type, 'null'] });

export const REPEAT_JSON_SCHEMA = {
  type: ['object', 'null'],
  additionalProperties: false,
  required: ['every', 'weekdays'],
  properties: {
    every: { type: 'string', enum: ['day', 'week', 'month'] },
    weekdays: { type: ['array', 'null'], items: { type: 'string', enum: [...BYDAY] } },
  },
} as const;

const DRAFT_PROPERTIES = { title: { type: 'string' }, due_date: nullable('string'), due_time: nullable('string'), repeat: REPEAT_JSON_SCHEMA } as const;
const DRAFT_REQUIRED = ['title', 'due_date', 'due_time', 'repeat'] as const;

/** One suggested reminder, or none (triage and the full read). */
export const REMINDER_DRAFT_JSON_SCHEMA = { type: ['object', 'null'], additionalProperties: false, required: DRAFT_REQUIRED, properties: DRAFT_PROPERTIES } as const;

/** What the spoken Reminder tile asks for: every reminder in what was said. */
export const SPOKEN_REMINDERS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reminders'],
  properties: { reminders: { type: 'array', items: { type: 'object', additionalProperties: false, required: DRAFT_REQUIRED, properties: DRAFT_PROPERTIES } } },
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function normalizeRepeat(raw: unknown): DraftRepeat | null {
  if (!isRecord(raw)) return null;
  const every = raw.every;
  if (every !== 'day' && every !== 'week' && every !== 'month') return null;
  if (every !== 'week') return { every, weekdays: null };
  const days = Array.isArray(raw.weekdays) ? BYDAY.filter((code) => (raw.weekdays as unknown[]).includes(code)) : [];
  return { every, weekdays: days.length > 0 ? days : null };
}

export function normalizeDraft(raw: unknown): ReminderDraft | null {
  if (!isRecord(raw)) return null;
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, MAX_TITLE) : '';
  if (!title) return null;
  return { title, due_date: isDay(raw.due_date) ? raw.due_date : null, due_time: isTime(raw.due_time) ? raw.due_time : null, repeat: normalizeRepeat(raw.repeat) };
}

/** The spoken answer's list, each one checked, at most MAX_SPOKEN_REMINDERS. */
export function normalizeDrafts(raw: unknown): ReminderDraft[] {
  if (!isRecord(raw) || !Array.isArray(raw.reminders)) return [];
  return raw.reminders
    .map(normalizeDraft)
    .filter((draft): draft is ReminderDraft => draft !== null)
    .slice(0, MAX_SPOKEN_REMINDERS);
}

/**
 * The stored rule for a repeat, and the day it starts on: a weekly reminder starts on the first of
 * its days on or after the day given, a monthly one repeats on that day of the month.
 */
export function repeatFrom(repeat: DraftRepeat, day: string): { rule: string | null; day: string } {
  if (repeat.every === 'day') return { rule: buildRule({ freq: 'daily' }), day };
  if (repeat.every === 'month') return { rule: buildRule({ freq: 'monthly', monthDay: Number(day.slice(8, 10)) }), day };
  const chosen = [...new Set((repeat.weekdays ?? []).map((name) => BYDAY.indexOf(name)))].filter((index) => index >= 0).sort((a, b) => a - b);
  const weekdays = chosen.length > 0 ? chosen : [weekdayOf(day)];
  let start = day;
  while (!weekdays.includes(weekdayOf(start))) start = addDays(start, 1);
  return { rule: buildRule({ freq: 'weekly', weekdays }), day: start };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** The wall-clock time at `at` in `timeZone`, HH:MM. An unknown zone is read as UTC. */
export function localTime(at: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(at);
    const get = (type: string) => Number(parts.find((part) => part.type === type)!.value);
    return `${pad(get('hour') % 24)}:${pad(get('minute'))}`;
  } catch {
    return at.toISOString().slice(11, 16);
  }
}

/**
 * When a reminder goes off if nobody said: about two hours on, on the hour, while it is before five
 * in the afternoon; from then on, nine the next morning.
 */
export function nextSensibleTime(now: Date, timeZone: string): { due_date: string; due_time: string } {
  const today = localDate(now, timeZone);
  const [hour, minute] = localTime(now, timeZone).split(':').map(Number);
  if (hour >= EVENING_HOUR) return { due_date: addDays(today, 1), due_time: MORNING };
  const later = hour + 2 + (minute > 0 ? 1 : 0);
  return { due_date: today, due_time: `${pad(later)}:00` };
}

/**
 * A draft made into a row's fields. Always a day and a time: nothing said is the next sensible
 * time, a day without a time is nine that morning, a time without a day is today when still ahead
 * and tomorrow when not. A day already behind is read as no day. A repeat starts on its first day
 * from then, and on the next one when that is today and the time has passed.
 */
export function draftToRow(draft: ReminderDraft, now: Date, timeZone: string): DraftRow {
  const today = localDate(now, timeZone);
  const clock = localTime(now, timeZone);
  let day = draft.due_date && draft.due_date >= today ? draft.due_date : null;
  let time = draft.due_time;
  if (!day && !time) ({ due_date: day, due_time: time } = nextSensibleTime(now, timeZone));
  if (!time) time = MORNING;
  if (!day) day = time > clock ? today : addDays(today, 1);
  if (!draft.repeat) return { title: draft.title, due_date: day, due_time: time, repeat_rule: null };
  let start = repeatFrom(draft.repeat, day);
  if (start.day === today && time <= clock) start = repeatFrom(draft.repeat, addDays(today, 1));
  return { title: draft.title, due_date: start.day, due_time: time, repeat_rule: start.rule };
}
