import * as Calendar from 'expo-calendar';

import type { CalendarEntry } from '@/lib/event-logic';

// Adding a saved event to the phone's calendar (PRD 7.7). Scribe asks for write-only access:
// it can add an event and nothing else, so it never reads the person's calendar.

export type CalendarAccess = 'granted' | 'ask' | 'denied';

export async function calendarAccess(): Promise<CalendarAccess> {
  try {
    const now = await Calendar.getCalendarPermissions(true);
    if (now.granted) return 'granted';
    return now.canAskAgain && now.status === 'undetermined' ? 'ask' : 'denied';
  } catch {
    return 'denied';
  }
}

/** Shows the system prompt. True when access was given. */
export async function requestCalendar(): Promise<boolean> {
  try {
    return (await Calendar.requestCalendarPermissions(true)).granted;
  } catch {
    return false;
  }
}

/** Puts the event into the person's default calendar. False when the phone refused. */
export async function addToCalendar(entry: CalendarEntry): Promise<boolean> {
  try {
    await Calendar.getDefaultCalendarSync().createEvent({
      title: entry.title,
      startDate: entry.startDate,
      endDate: entry.endDate,
      allDay: entry.allDay,
      location: entry.location ?? undefined,
      notes: entry.notes || undefined,
      timeZone: entry.timeZone,
      ...(entry.url ? { url: entry.url } : {}),
    });
    return true;
  } catch {
    return false;
  }
}
