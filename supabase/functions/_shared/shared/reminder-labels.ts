// GENERATED from packages/shared/src/reminder-labels.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The wordings of a suggested time (PRD 6.5): the button that offers it, the button once it is
// set, and the short form on a pill. Also the date line and the day-before suggestion of an event.
import { addDays, isDay, isTime, localDate } from './dates.ts';

export type ReminderTime = { due_date: string; due_time: string | null };

const utc = (day: string) => {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date));
};

/** "Fri, Jan 15" */
export function weekdayDate(day: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(utc(day));
}

/** "6 PM", "9:30 AM", or with `full` "6:00 PM". */
export function clock(time: string, full = false): string {
  const [hours, minutes] = time.split(':').map(Number);
  const hour = hours % 12 === 0 ? 12 : hours % 12;
  const half = hours < 12 ? 'AM' : 'PM';
  return minutes === 0 && !full ? `${hour} ${half}` : `${hour}:${String(minutes).padStart(2, '0')} ${half}`;
}

export function reminderLabels(reminder: ReminderTime, today: string): { ask: string; set: string; short: string } {
  const near = reminder.due_date === today ? 'today' : reminder.due_date === addDays(today, 1) ? 'tomorrow' : null;
  const day = near ?? weekdayDate(reminder.due_date);
  const time = reminder.due_time && isTime(reminder.due_time.slice(0, 5)) ? reminder.due_time.slice(0, 5) : null;
  const capital = day.charAt(0).toUpperCase() + day.slice(1);
  return {
    ask: time ? `Remind me ${day} at ${clock(time)}` : `Remind me ${day}`,
    set: time ? `Reminder set for ${day}, ${clock(time, true)}` : `Reminder set for ${day}`,
    // A day further off is named by its date alone, which is what fits on a pill.
    short: time && near ? `${capital} ${clock(time)}` : capital,
  };
}

/** The local day and time of an event start. A start with no zone marker is already local. */
function localStart(startsAt: string | null, timeZone: string | null): { day: string; time: string | null } | null {
  if (!startsAt) return null;
  const plain = startsAt.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?)?$/);
  if (plain) return isDay(plain[1]) ? { day: plain[1], time: plain[2] && isTime(plain[2]) ? plain[2] : null } : null;
  const at = new Date(startsAt);
  if (Number.isNaN(at.getTime())) return null;
  const zone = timeZone ?? 'UTC';
  let time: string;
  try {
    time = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  } catch {
    time = at.toISOString().slice(11, 16);
  }
  return { day: localDate(at, zone), time };
}

/** "Sat, Jan 16 · 8:00 PM" */
export function eventDateLine(startsAt: string | null, timeZone: string | null): string | null {
  const start = localStart(startsAt, timeZone);
  if (!start) return null;
  return start.time ? `${weekdayDate(start.day)} · ${clock(start.time, true)}` : weekdayDate(start.day);
}

/** Scribe suggests the day before an event, at 6 PM. */
export function dayBefore(startsAt: string | null, timeZone: string | null): ReminderTime | null {
  const start = localStart(startsAt, timeZone);
  return start ? { due_date: addDays(start.day, -1), due_time: '18:00' } : null;
}

/** The start of an event as local parts, for the calendar and the reminder. */
export const eventStart = localStart;
