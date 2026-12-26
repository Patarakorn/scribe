// Reads a day and a time out of a reminder as it is typed: "Call the ryokan Saturday 9am"
// (PRD 6.10). Runs on the phone, on its own clock. Pure, so it is tested without one.
import * as chrono from 'chrono-node/en';

export type ParsedReminder = {
  /** The words with the date taken out. */
  title: string;
  due_date: string;
  /** HH:MM, or null when only a day was written. */
  due_time: string | null;
};

const pad = (value: number) => String(value).padStart(2, '0');
const dayOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** "25 minutes" in "Push day, 25 minutes" is a length, not a time. */
const BARE_LENGTH = /^(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)$/i;
/** The design's hours for the parts of a day. */
const DAY_PARTS: [RegExp, string][] = [
  [/\bmorning\b/i, '09:00'],
  [/\bafternoon\b/i, '14:00'],
  [/\bevening\b/i, '19:00'],
  [/\b(?:tonight|night)\b/i, '20:00'],
];
const CONNECTORS = /(?:^|\s)(?:on|at|this|next|by|for|in the|due)$/i;

export function parseReminder(text: string, now: Date): ParsedReminder | null {
  const found = chrono.casual.parse(text, now, { forwardDate: true }).find((result) => !BARE_LENGTH.test(result.text.trim()));
  if (!found) return null;
  const start = found.start;
  const date = start.date();

  const named = start.isCertain('weekday') || start.isCertain('day') || start.isCertain('month');
  let time: string | null = null;
  const part = DAY_PARTS.find(([word]) => word.test(found.text));
  if (start.isCertain('hour')) {
    let hour = start.get('hour') ?? 0;
    // "at 5" with no am or pm is the afternoon.
    if (!start.isCertain('meridiem') && hour >= 1 && hour <= 7) hour += 12;
    time = `${pad(hour)}:${pad(start.get('minute') ?? 0)}`;
  } else if (part) {
    time = part[1];
  }

  let day = dayOf(date);
  const today = dayOf(now);
  if (!named) {
    // Only a time: today while it is still ahead, otherwise tomorrow.
    const ahead = time !== null && time > `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    day = ahead || part ? today : dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    if (time === null) day = dayOf(date);
  } else if (start.isCertain('weekday') && !start.isCertain('day') && day <= today) {
    // A weekday is the coming one: "Sunday", said on a Sunday, is a week away.
    day = dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7));
  }

  const rest = `${text.slice(0, found.index)} ${text.slice(found.index + found.text.length)}`
    .replace(/\s+/g, ' ')
    .trim()
    .replace(CONNECTORS, '')
    .replace(/[\s,;:–-]+$/, '')
    .trim();
  return { title: rest || text.trim(), due_date: day, due_time: time };
}
