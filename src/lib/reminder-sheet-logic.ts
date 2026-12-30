// The reminder sheet (PRD 6.10): what its chips show, what a tap changes, and what is saved.
// Pure, so it is tested without a phone.
import { addDays, comingWeekday } from '@scribe/shared/dates';
import { clock } from '@scribe/shared/reminder-labels';
import { buildRule, dayLabel, parseRule, WEEKDAY_LETTERS, WEEKDAY_NAMES, weekdayOf, type Repeat } from '@scribe/shared/reminders';

import type { ParsedReminder } from '@/lib/reminder-parse';

export type RepeatChoice = 'never' | 'daily' | 'weekly' | 'monthly';

/** `review` is the suggestion on the after-capture card: shown as details, added rather than saved. */
export type SheetMode = 'new' | 'edit' | 'review';

export type SheetState = {
  mode: SheetMode;
  id: string | null;
  title: string;
  due_date: string | null;
  /** HH:MM */
  due_time: string | null;
  repeat: RepeatChoice;
  /** Monday is 0. Kept while another repeat is chosen, so going back to Weekly finds them. */
  weekdays: number[];
  areaIds: string[];
  flagged: boolean;
  sourceItemId: string | null;
};

export type SheetReminder = {
  id: string;
  title: string;
  due_date: string | null;
  due_time: string | null;
  repeat_rule: string | null;
  flagged: boolean;
  area_ids: string[];
  source_item_id: string | null;
};

export type ReminderPayload = Omit<SheetReminder, 'id'>;

/** A new reminder is for today, with no time (the board). A list it was opened from sets its Area or its flag. */
export function newSheet(today: string, start: { areaIds?: string[]; flagged?: boolean } = {}): SheetState {
  return { mode: 'new', id: null, title: '', due_date: today, due_time: null, repeat: 'never', weekdays: [], areaIds: start.areaIds ?? [], flagged: start.flagged ?? false, sourceItemId: null };
}

export function editSheet(reminder: SheetReminder, mode: 'edit' | 'review' = 'edit'): SheetState {
  const repeat = parseRule(reminder.repeat_rule);
  return {
    mode,
    id: reminder.id,
    title: reminder.title,
    due_date: reminder.due_date,
    due_time: reminder.due_time ? reminder.due_time.slice(0, 5) : null,
    repeat: repeat?.freq ?? 'never',
    weekdays: repeat?.freq === 'weekly' ? repeat.weekdays : [],
    areaIds: [...reminder.area_ids],
    flagged: reminder.flagged,
    sourceItemId: reminder.source_item_id,
  };
}

export function sheetLabels(sheet: SheetState): { heading: string; action: string } {
  return { heading: sheet.mode === 'new' ? 'New reminder' : 'Reminder details', action: sheet.mode === 'edit' ? 'Save changes' : 'Add reminder' };
}

export const canSave = (sheet: SheetState) => sheet.title.trim().length > 0;

// ------------------------------------------------------------------ day and time

/** Saturday is 6 when Sunday is 0 (`comingWeekday`). */
const SATURDAY = 6;

/** Today, Tomorrow, and the first Saturday after tomorrow. */
export function dayChips(sheet: SheetState, today: string) {
  const tomorrow = addDays(today, 1);
  const days = [today, tomorrow, comingWeekday(tomorrow, SATURDAY)].map((day) => ({ label: dayLabel(day, today), day, on: sheet.due_date === day }));
  const own = sheet.due_date !== null && !days.some((chip) => chip.on);
  return { days, custom: { label: own ? dayLabel(sheet.due_date as string, today) : 'Pick a date', on: own } };
}

const TIMES: (string | null)[] = [null, '09:00', '14:00', '20:00'];

export function timeChips(sheet: SheetState) {
  const times = TIMES.map((time) => ({ label: time ? clock(time, true) : 'No time', time, on: sheet.due_time === time }));
  const own = sheet.due_time !== null && !times.some((chip) => chip.on);
  return { times, custom: { label: own ? clock(sheet.due_time as string, true) : 'Pick a time', on: own } };
}

export const setDay = (sheet: SheetState, day: string): SheetState => ({ ...sheet, due_date: day });
export const setTime = (sheet: SheetState, time: string | null): SheetState => ({ ...sheet, due_time: time });

/** Typing in the title. A day or time read from the words picks the chips; a day alone leaves the time. */
export function setTitle(sheet: SheetState, title: string, parsed: ParsedReminder | null): SheetState {
  if (!parsed) return { ...sheet, title };
  return { ...sheet, title, due_date: parsed.due_date, due_time: parsed.due_time ?? sheet.due_time };
}

// ------------------------------------------------------------------ repeat, Areas

const REPEATS: [RepeatChoice, string][] = [['never', 'Never'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly']];

export function repeatChips(sheet: SheetState) {
  return REPEATS.map(([repeat, label]) => ({ repeat, label, on: sheet.repeat === repeat }));
}

/** The seven days under Weekly. Null for every other repeat. */
export function weekdayChips(sheet: SheetState) {
  if (sheet.repeat !== 'weekly') return null;
  return WEEKDAY_LETTERS.map((label, weekday) => ({ label, name: WEEKDAY_NAMES[weekday], weekday, on: sheet.weekdays.includes(weekday) }));
}

/** Weekly starts on the reminder's own day of the week. */
export function setRepeat(sheet: SheetState, repeat: RepeatChoice): SheetState {
  const weekdays = repeat === 'weekly' && sheet.weekdays.length === 0 && sheet.due_date ? [weekdayOf(sheet.due_date)] : sheet.weekdays;
  return { ...sheet, repeat, weekdays };
}

export function toggleWeekday(sheet: SheetState, weekday: number): SheetState {
  const weekdays = sheet.weekdays.includes(weekday) ? sheet.weekdays.filter((day) => day !== weekday) : [...sheet.weekdays, weekday].sort((a, b) => a - b);
  return { ...sheet, weekdays };
}

export function toggleArea(sheet: SheetState, areaId: string): SheetState {
  return { ...sheet, areaIds: sheet.areaIds.includes(areaId) ? sheet.areaIds.filter((id) => id !== areaId) : [...sheet.areaIds, areaId] };
}

export const setFlagged = (sheet: SheetState, flagged: boolean): SheetState => ({ ...sheet, flagged });

// ------------------------------------------------------------------ saving

/**
 * What is written. The date words leave the title when the day and time were read from it. A repeat needs a
 * day (today, when the reminder had none), and a weekly one starts on a day it falls on.
 */
export function toPayload(sheet: SheetState, parsed: ParsedReminder | null, today?: string): ReminderPayload {
  // The words stay in the title when the day or time they named was changed by hand afterwards.
  const read = parsed !== null && sheet.due_date === parsed.due_date && (parsed.due_time === null || sheet.due_time === parsed.due_time);
  const title = ((read ? parsed.title : '') || sheet.title).replace(/\s+/g, ' ').trim();
  let day = sheet.due_date;
  let repeat: Repeat | null = null;
  if (sheet.repeat !== 'never') {
    day = day ?? today ?? null;
    if (day) {
      if (sheet.repeat === 'daily') repeat = { freq: 'daily' };
      else if (sheet.repeat === 'monthly') repeat = { freq: 'monthly', monthDay: Number(day.slice(8, 10)) };
      else {
        const weekdays = sheet.weekdays.length > 0 ? sheet.weekdays : [weekdayOf(day)];
        while (!weekdays.includes(weekdayOf(day))) day = addDays(day, 1);
        repeat = { freq: 'weekly', weekdays };
      }
    }
  }
  return {
    title,
    due_date: day,
    due_time: day ? sheet.due_time : null,
    repeat_rule: buildRule(repeat),
    flagged: sheet.flagged,
    area_ids: [...sheet.areaIds],
    source_item_id: sheet.sourceItemId,
  };
}

// ------------------------------------------------------------------ a suggestion, before Add (M12)

/**
 * A suggested reminder opened to be changed before it is added: the sheet filled in with what
 * Scribe suggested. It starts in the Areas of the save it came from, which is where Add files it,
 * unless the suggestion already has its own.
 */
export function suggestionSheet(suggestion: SheetReminder, saveAreaIds: readonly string[]): SheetState {
  const sheet = editSheet(suggestion, 'review');
  return sheet.areaIds.length > 0 || !suggestion.source_item_id ? sheet : { ...sheet, areaIds: [...saveAreaIds] };
}

/** The columns of a reminder the sheet decides. Its Areas are rows of their own. */
export const reminderFields = (payload: ReminderPayload) => ({
  title: payload.title,
  due_date: payload.due_date,
  due_time: payload.due_time,
  repeat_rule: payload.repeat_rule,
  flagged: payload.flagged,
});

/**
 * What became of Add on a suggestion. The write names the row, and a suggestion can be taken back
 * while its card or its sheet is open (M13: the save was moved, or read with a new note, and the
 * reminder did not fit). `gone`: no row was there to change, so nothing was added.
 */
export type AcceptOutcome = 'added' | 'gone' | 'failed';

export function acceptOutcome(sent: { error: unknown; data: readonly unknown[] | null }): AcceptOutcome {
  if (sent.error) return 'failed';
  return (sent.data?.length ?? 0) > 0 ? 'added' : 'gone';
}

/** Said when Add was pressed on a suggestion that is no longer there. */
export const SUGGESTION_GONE = 'That reminder no longer fits where this save is.';

/** What the person is told when Add did not add. One that is gone cannot be tried again. */
export const acceptFailure = (gone: boolean): string => (gone ? SUGGESTION_GONE : 'Couldn’t add the reminder. Try again.');

/** What Add writes onto the suggestion: the sheet's fields, and the status that makes it a reminder. */
export const suggestionWrite = (payload: ReminderPayload) => ({ ...reminderFields(payload), status: 'open' as const, snoozed_until: null });
