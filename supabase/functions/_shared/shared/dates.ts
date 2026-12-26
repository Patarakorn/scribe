// GENERATED from packages/shared/src/dates.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Calendar dates in a person's own time zone. A day is always written YYYY-MM-DD.

const pad = (n: number) => String(n).padStart(2, '0');

/** The calendar date at `at` in `timeZone`. An unknown zone falls back to UTC. */
export function localDate(at: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
    const get = (type: string) => parts.find((part) => part.type === type)!.value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

/** "Dec 24": the short date used in source lines and row captions. */
export function shortDate(at: Date, timeZone: string): string {
  const [year, month, day] = localDate(at, timeZone).split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(year, month - 1, day)));
}

export function addDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + count));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/** The next `weekday` (0 = Sunday) after `day`. Never `day` itself. */
export function comingWeekday(day: string, weekday: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const current = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return addDays(day, ((weekday - current + 7) % 7) || 7);
}

/** True for a real calendar date written YYYY-MM-DD. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return addDays(value, 0) === value;
}

/** True for a 24-hour time written HH:MM. */
export function isTime(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** The instant a calendar day starts in `timeZone`. An unknown zone is read as UTC. */
export function dayStart(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const utc = Date.UTC(year, month - 1, date);
  // The zone's offset at a guess, then once more at the corrected instant, which settles days that change clocks.
  const offset = (at: number): number | null => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
      const get = (type: string) => Number(parts.find((part) => part.type === type)!.value);
      return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at;
    } catch {
      return null;
    }
  };
  const first = offset(utc);
  if (first === null) return new Date(utc);
  const second = offset(utc - first) ?? first;
  return new Date(utc - second);
}

/** The instant of `time` (HH:MM, 24 hours) on a calendar day in `timeZone`, following clock changes. */
export function localInstant(day: string, time: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  const wall = Date.UTC(year, month - 1, date, hours, minutes);
  const offset = (at: number): number | null => {
    try {
      const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
      const get = (type: string) => Number(parts.find((part) => part.type === type)!.value);
      return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second')) - at;
    } catch {
      return null;
    }
  };
  const first = offset(wall);
  if (first === null) return new Date(wall);
  const second = offset(wall - first) ?? first;
  return new Date(wall - second);
}
