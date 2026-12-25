// The event card (PRD 7.7): what goes into the calendar, and where "Open in Maps" leads.
import { eventStart } from '@scribe/shared/reminder-labels';
import type { EventData } from '@scribe/shared/understand';

export type CalendarEntry = { title: string; startDate: Date; endDate: Date; allDay: boolean; location: string | null; notes: string; timeZone: string; url?: string };

const HOUR = 60 * 60 * 1000;

/** The instant a wall-clock time happens in a time zone. */
function zoned(day: string, time: string, timeZone: string): Date {
  const guess = new Date(`${day}T${time}:00Z`);
  const shown = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(guess);
  const part = (type: string) => shown.find((entry) => entry.type === type)!.value;
  const asUtc = Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:00Z`);
  return new Date(guess.getTime() - (asUtc - guess.getTime()));
}

function instant(value: string | null, zone: string): Date | null {
  if (!value) return null;
  // A time with its own zone marker is already an instant.
  if (/(Z|[+-]\d{2}:?\d{2})$/.test(value)) {
    const at = new Date(value);
    return Number.isNaN(at.getTime()) ? null : at;
  }
  const start = eventStart(value, zone);
  if (!start) return null;
  try {
    return zoned(start.day, start.time ?? '00:00', zone);
  } catch {
    return null;
  }
}

/** The calendar entry for an event, or null when the flyer gave no date. Two hours long unless it says. */
export function calendarDetails(event: EventData, deviceTimeZone: string): CalendarEntry | null {
  const zone = event.timezone ?? deviceTimeZone;
  const local = eventStart(event.starts_at, zone);
  const startDate = instant(event.starts_at, zone);
  if (!local || !startDate) return null;
  const allDay = local.time === null;
  const stated = instant(event.ends_at, zone);
  const endDate = stated && stated > startDate ? stated : new Date(startDate.getTime() + (allDay ? 24 : 2) * HOUR);
  const location = [event.venue, event.address].filter(Boolean).join(', ') || null;
  const notes = [event.organizer, ...event.details.map((detail) => `${detail.label}: ${detail.value}`)].filter(Boolean).join('\n');
  return { title: event.title, startDate, endDate, allDay, location, notes, timeZone: zone, ...(event.url ? { url: event.url } : {}) };
}

/** The Apple Maps link for the venue. */
export function mapsUrl(event: Pick<EventData, 'venue' | 'address' | 'lat' | 'lng'>): string | null {
  const place = [event.venue, event.address].filter(Boolean).join(', ');
  if (event.lat !== null && event.lng !== null) return `https://maps.apple.com/?q=${encodeURIComponent(event.venue ?? place ?? 'Event')}&ll=${event.lat},${event.lng}`;
  return place ? `https://maps.apple.com/?q=${encodeURIComponent(place)}` : null;
}
