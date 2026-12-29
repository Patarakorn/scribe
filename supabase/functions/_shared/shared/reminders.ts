// GENERATED from packages/shared/src/reminders.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Reminders (PRD 6.10): repeats, the tiles and lists, the words on rows, toasts and alerts, and
// which alerts should be waiting on the phone. Pure, so the app and the chat function share it
// and all of it is tested without a phone.
import { addDays, isDay, isTime, localInstant } from './dates.ts';
import { clock, weekdayDate } from './reminder-labels.ts';

export type ReminderStatus = 'suggested' | 'open' | 'done' | 'dismissed';

/** A reminder as the app holds it: the row, with the Areas it is in. */
export type ReminderRow = {
  id: string;
  title: string;
  due_date: string | null;
  due_time: string | null;
  repeat_rule: string | null;
  flagged: boolean;
  status: ReminderStatus;
  source_item_id: string | null;
  created_via: string;
  completed_at: string | null;
  snoozed_until: string | null;
  created_at: string;
  area_ids: string[];
  /** The goal this is a step toward (PRD 11), when there is one. */
  goal_id?: string | null;
};

const hhmm = (time: string | null | undefined): string | null => (time && isTime(time.slice(0, 5)) ? time.slice(0, 5) : null);
const parts = (day: string) => day.split('-').map(Number) as [number, number, number];
const utc = (day: string) => {
  const [year, month, date] = parts(day);
  return new Date(Date.UTC(year, month - 1, date));
};
const pad = (value: number) => String(value).padStart(2, '0');

// ------------------------------------------------------------------ repeats

/** Weekdays are counted from Monday (0) to Sunday (6), the order of the chips on the sheet. */
export type Repeat = { freq: 'daily' } | { freq: 'weekly'; weekdays: number[] } | { freq: 'monthly'; monthDay: number | null };

const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;

/** Monday is 0. */
export function weekdayOf(day: string): number {
  return (utc(day).getUTCDay() + 6) % 7;
}

const sortedDays = (weekdays: readonly number[]) => [...new Set(weekdays.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b);

/** The repeat as it is stored: the RRULE subset v1 uses (PRD 6.10). */
export function buildRule(repeat: Repeat | null): string | null {
  if (!repeat) return null;
  if (repeat.freq === 'daily') return 'FREQ=DAILY';
  if (repeat.freq === 'weekly') {
    const days = sortedDays(repeat.weekdays);
    return days.length > 0 ? `FREQ=WEEKLY;BYDAY=${days.map((day) => BYDAY[day]).join(',')}` : 'FREQ=WEEKLY';
  }
  return repeat.monthDay ? `FREQ=MONTHLY;BYMONTHDAY=${repeat.monthDay}` : 'FREQ=MONTHLY';
}

/** A stored rule read back. Anything v1 does not write is read as no repeat. */
export function parseRule(rule: string | null | undefined): Repeat | null {
  if (!rule) return null;
  const fields = new Map<string, string>();
  for (const part of rule.replace(/^RRULE:/i, '').split(';')) {
    const [name, value] = part.split('=');
    if (name && value) fields.set(name.trim().toUpperCase(), value.trim().toUpperCase());
  }
  const freq = fields.get('FREQ');
  if (freq === 'DAILY') return { freq: 'daily' };
  if (freq === 'WEEKLY') {
    const days = (fields.get('BYDAY') ?? '').split(',').map((code) => BYDAY.indexOf(code as (typeof BYDAY)[number]));
    return { freq: 'weekly', weekdays: sortedDays(days) };
  }
  if (freq === 'MONTHLY') {
    const day = Number(fields.get('BYMONTHDAY'));
    return { freq: 'monthly', monthDay: Number.isInteger(day) && day >= 1 && day <= 31 ? day : null };
  }
  return null;
}

const monthLength = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The first time a rule falls after `day`. Null when there is no rule. */
export function nextOccurrence(rule: string | null | undefined, day: string): string | null {
  const repeat = parseRule(rule);
  if (!repeat || !isDay(day)) return null;
  if (repeat.freq === 'daily') return addDays(day, 1);
  if (repeat.freq === 'weekly') {
    const days = repeat.weekdays.length > 0 ? repeat.weekdays : [weekdayOf(day)];
    for (let ahead = 1; ahead <= 7; ahead += 1) {
      const candidate = addDays(day, ahead);
      if (days.includes(weekdayOf(candidate))) return candidate;
    }
    return null;
  }
  const [year, month, date] = parts(day);
  const wanted = repeat.monthDay ?? date;
  // Later this month when the wanted day is still ahead (a short month put it on an earlier day).
  const here = Math.min(wanted, monthLength(year, month));
  if (here > date) return `${year}-${pad(month)}-${pad(here)}`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${pad(nextMonth)}-${pad(Math.min(wanted, monthLength(nextYear, nextMonth)))}`;
}

/**
 * Where a repeat goes when it is completed on `today`: past its own date, and never to a day
 * that is already behind.
 */
export function advanceDate(rule: string | null | undefined, dueDate: string, today: string): string | null {
  const yesterday = addDays(today, -1);
  return nextOccurrence(rule, dueDate > yesterday ? dueDate : yesterday);
}

/** " · Weekly on Mon, Thu", after the date on a row. */
export function repeatText(rule: string | null | undefined): string {
  const repeat = parseRule(rule);
  if (!repeat) return '';
  if (repeat.freq === 'daily') return ' · Daily';
  if (repeat.freq === 'monthly') return ' · Monthly';
  return repeat.weekdays.length > 0 ? ` · Weekly on ${repeat.weekdays.map((day) => WEEKDAY_NAMES[day]).join(', ')}` : ' · Weekly';
}

// ------------------------------------------------------------------ words

/** "Today", "Tomorrow", or "Sat, Dec 26". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  return weekdayDate(day);
}

export type DayPart = 'Morning' | 'Afternoon' | 'Tonight';

/** A reminder with no time sits with the morning. */
export function partOfDay(time: string | null): DayPart {
  const clean = hhmm(time);
  if (!clean) return 'Morning';
  const hour = Number(clean.slice(0, 2));
  return hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Tonight';
}

/** "12/20/26, 4:30 PM · Weekly on Mon, Thu" */
export function dateLine(row: Pick<ReminderRow, 'due_date' | 'due_time' | 'repeat_rule'>): string {
  if (!row.due_date) return repeatText(row.repeat_rule).replace(/^ · /, '');
  const [year, month, date] = parts(row.due_date);
  const time = hhmm(row.due_time);
  return `${month}/${date}/${String(year).slice(2)}${time ? `, ${clock(time, true)}` : ''}${repeatText(row.repeat_rule)}`;
}

/** Red on the row: its day is behind and it is still open. A snooze that has not rung yet holds it off. */
export function isOverdue(row: Pick<ReminderRow, 'due_date' | 'status' | 'snoozed_until'>, today: string, now: number): boolean {
  if (row.status !== 'open' || !row.due_date || row.due_date >= today) return false;
  return !(row.snoozed_until && Date.parse(row.snoozed_until) > now);
}

/** "Added · Sat, Dec 26, 9:00 AM" */
export function addedToast(dueDate: string | null, dueTime: string | null, today: string): string {
  if (!dueDate) return 'Added';
  const time = hhmm(dueTime);
  return `Added · ${dayLabel(dueDate, today)}${time ? `, ${clock(time, true)}` : ''}`;
}

export type ListView = 'today' | 'scheduled' | 'all' | 'flagged' | 'completed' | `area-${string}`;

/** The list a toast's View opens: where the reminder that was just added is. */
export function toastView(dueDate: string | null, today: string): 'today' | 'scheduled' | 'all' {
  if (!dueDate) return 'all';
  return dueDate > today ? 'scheduled' : 'today';
}

/** "Saturday" within the coming week, "today", "tomorrow", otherwise "Jan 15". */
function looseDay(day: string, today: string): string {
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  const within = day > today && day <= addDays(today, 7);
  return new Intl.DateTimeFormat('en-US', within ? { timeZone: 'UTC', weekday: 'long' } : { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(utc(day));
}

/** "Buy groceries from your screenshot, Saturday?" */
export function suggestionText(title: string, noun: string | null, dueDate: string | null, today: string): string {
  const from = noun ? ` from your ${noun}` : '';
  return `${title}${from}${dueDate ? `, ${looseDay(dueDate, today)}` : ''}?`;
}

/** "Added for Saturday, 9:00 AM" */
export function suggestionAddedToast(dueDate: string | null, dueTime: string | null, today: string): string {
  if (!dueDate) return 'Added';
  const time = hhmm(dueTime);
  return `Added for ${looseDay(dueDate, today)}${time ? `, ${clock(time, true)}` : ''}`;
}

/** What an alert needs to know about the save its reminder came from. */
export type AlertSource = { noun: string; savedOn: string; items: number; list?: boolean };

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

/**
 * "Due at 6:00 PM. Eight items from the note you screenshotted on Dec 18." (the board's line: a
 * list that came from a screenshot), or "Due at 4:30 PM. From the reel you saved on Dec 9."
 */
export function alertBody(dueTime: string | null, source: AlertSource | null): string {
  const time = hhmm(dueTime);
  const due = time ? `Due at ${clock(time, true)}.` : 'Due today.';
  if (!source) return due;
  const where = source.noun === 'screenshot' && source.list ? `the note you screenshotted on ${source.savedOn}.` : `the ${source.noun} you saved on ${source.savedOn}.`;
  if (source.items < 1) return `${due} From ${where}`;
  const count = NUMBER_WORDS[source.items] ?? String(source.items);
  return `${due} ${count} ${source.items === 1 ? 'item' : 'items'} from ${where}`;
}

// ------------------------------------------------------------------ tiles and lists

const isOpen = (row: ReminderRow) => row.status === 'open';

/** By day, then time (a reminder with no time leads its day), then the order they were made. Undated ones come last. */
function byDue(a: ReminderRow, b: ReminderRow): number {
  if (a.due_date !== b.due_date) return !a.due_date ? 1 : !b.due_date ? -1 : a.due_date < b.due_date ? -1 : 1;
  const [first, second] = [hhmm(a.due_time) ?? '', hhmm(b.due_time) ?? ''];
  if (first !== second) return first < second ? -1 : 1;
  return a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0;
}

export type TileCounts = { today: number; scheduled: number; all: number; flagged: number; completed: number };

export function tileCounts(rows: readonly ReminderRow[], today: string): TileCounts {
  const open = rows.filter(isOpen);
  return {
    today: open.filter((row) => row.due_date !== null && row.due_date <= today).length,
    scheduled: open.filter((row) => row.due_date !== null).length,
    all: open.length,
    flagged: open.filter((row) => row.flagged).length,
    completed: rows.filter((row) => row.status === 'done').length,
  };
}

/** How many open reminders an Area has, for "By Area". */
export function areaCount(rows: readonly ReminderRow[], areaId: string): number {
  return rows.filter((row) => isOpen(row) && row.area_ids.includes(areaId)).length;
}

export type ReminderGroup = { label: string; rows: ReminderRow[] };
export type ReminderList = { title: string; sub: string; groups: ReminderGroup[]; empty: boolean };

const TITLES = { today: 'Today', scheduled: 'Scheduled', all: 'All', flagged: 'Flagged', completed: 'Completed' } as const;

/** One list as it is shown: its title, the line under it, and its rows in groups. */
export function listFor(view: ListView, rows: readonly ReminderRow[], today: string, areaTitle = ''): ReminderList {
  const open = rows.filter(isOpen).sort(byDue);
  const group = (label: string, list: ReminderRow[]): ReminderGroup => ({ label, rows: list });
  const single = (list: ReminderRow[]) => (list.length > 0 ? [group('', list)] : []);
  let title: string;
  let sub: string;
  let groups: ReminderGroup[];
  if (view === 'today') {
    const due = open.filter((row) => row.due_date !== null && row.due_date <= today);
    title = TITLES.today;
    sub = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(utc(today));
    groups = (['Morning', 'Afternoon', 'Tonight'] as const).map((part) => group(part, due.filter((row) => partOfDay(row.due_time) === part)));
  } else if (view === 'scheduled') {
    const dated = open.filter((row) => row.due_date !== null);
    title = TITLES.scheduled;
    sub = `${dated.length} with a date`;
    groups = [
      group('Overdue', dated.filter((row) => row.due_date! < today)),
      group('Today', dated.filter((row) => row.due_date === today)),
      group('Upcoming', dated.filter((row) => row.due_date! > today)),
    ];
  } else if (view === 'all') {
    title = TITLES.all;
    sub = `${open.length} open`;
    groups = single(open);
  } else if (view === 'flagged') {
    const flagged = open.filter((row) => row.flagged);
    title = TITLES.flagged;
    sub = `${flagged.length} flagged`;
    groups = single(flagged);
  } else if (view === 'completed') {
    const done = rows.filter((row) => row.status === 'done').sort((a, b) => ((a.completed_at ?? '') < (b.completed_at ?? '') ? 1 : -1));
    title = TITLES.completed;
    sub = `${done.length} done`;
    groups = single(done);
  } else {
    const areaId = view.slice('area-'.length);
    const inArea = open.filter((row) => row.area_ids.includes(areaId));
    title = areaTitle;
    sub = `${inArea.length} open`;
    groups = single(inArea);
  }
  groups = groups.filter((entry) => entry.rows.length > 0);
  return { title, sub, groups, empty: groups.length === 0 };
}

/** True for the names a list route may have. */
export function isListView(value: unknown): value is ListView {
  return typeof value === 'string' && (value in TITLES || /^area-.+/.test(value));
}

// ------------------------------------------------------------------ alerts

/** With a day and no time, the alert comes at nine in the morning. */
export const ALERT_TIME_WITHOUT_ONE = '09:00';
/** iOS keeps 64 waiting alerts for an app; the nearest 60 are scheduled (PRD 6.10). */
export const ALERT_LIMIT = 60;
/** How many coming times of one repeat wait on the phone. They are topped up whenever the app opens. */
export const ALERTS_PER_REPEAT = 4;
export const ALERT_PREFIX = 'rem:';

export type AlertKind = 'list' | 'save' | 'plain';
export type PlannedAlert = { id: string; at: number; reminderId: string; itemId: string | null; title: string; body: string; kind: AlertKind };

export type AlertOptions = { now: number; timeZone: string; today: string; alertsOn: boolean; limit?: number; perRepeat?: number };

function hash(text: string): string {
  let value = 5381;
  for (let index = 0; index < text.length; index += 1) value = ((value << 5) + value + text.charCodeAt(index)) >>> 0;
  return value.toString(36);
}

/**
 * The alerts that should be waiting on the phone, soonest first: one for each open reminder with
 * a day, at its time or at its snooze, and the next few times of each repeat. An alert's id says
 * which reminder, when, and what it reads, so a change to any of them is a different alert.
 */
export function planAlerts(rows: readonly ReminderRow[], sources: Readonly<Record<string, AlertSource | undefined>>, options: AlertOptions): PlannedAlert[] {
  if (!options.alertsOn) return [];
  const planned: PlannedAlert[] = [];
  for (const row of rows) {
    if (row.status !== 'open' || !row.due_date || !isDay(row.due_date)) continue;
    const time = hhmm(row.due_time);
    const source = (row.source_item_id && sources[row.source_item_id]) || null;
    const kind: AlertKind = !source ? 'plain' : source.list ? 'list' : 'save';
    const body = alertBody(time, source);
    const add = (at: number) => {
      if (at <= options.now) return;
      planned.push({ id: `${ALERT_PREFIX}${row.id}:${at}:${hash(`${row.title}|${body}|${kind}`)}`, at, reminderId: row.id, itemId: source ? row.source_item_id : null, title: row.title, body, kind });
    };
    const instant = (day: string) => localInstant(day, time ?? ALERT_TIME_WITHOUT_ONE, options.timeZone).getTime();
    const snooze = row.snoozed_until ? Date.parse(row.snoozed_until) : NaN;

    if (!parseRule(row.repeat_rule)) {
      // "In an hour" replaces the alert that was answered.
      add(Number.isNaN(snooze) ? instant(row.due_date) : snooze);
      continue;
    }
    if (!Number.isNaN(snooze)) add(snooze);
    // A repeat that is behind is still counted from today: its coming times are what can still ring.
    const start = row.due_date > options.today ? row.due_date : options.today;
    let day: string | null = start === row.due_date ? start : nextOccurrence(row.repeat_rule, addDays(start, -1));
    for (let count = 0; day && count < (options.perRepeat ?? ALERTS_PER_REPEAT); count += 1) {
      add(instant(day));
      day = nextOccurrence(row.repeat_rule, day);
    }
  }
  return planned.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(0, options.limit ?? ALERT_LIMIT);
}

/** What to cancel and what to schedule so the phone holds exactly `planned`. Alerts that are not reminders are left alone. */
export function diffAlerts(planned: readonly PlannedAlert[], scheduledIds: readonly string[]): { cancel: string[]; add: PlannedAlert[] } {
  const wanted = new Set(planned.map((alert) => alert.id));
  const have = new Set(scheduledIds);
  return {
    cancel: scheduledIds.filter((id) => id.startsWith(ALERT_PREFIX) && !wanted.has(id)),
    add: planned.filter((alert) => !have.has(alert.id)),
  };
}
