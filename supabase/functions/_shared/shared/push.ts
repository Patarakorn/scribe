// GENERATED from packages/shared/src/push.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The alert for a suggested reminder (Notifications · lock screen board, PRD 6.9). The worker
// builds it from the save and the reminder as they are when it is sent; the app registers the
// category so the two buttons show under it.
import { addDays, isDay, isTime } from './dates.ts';
import type { ItemType } from './items.ts';

/** What Expo's push service hands a phone. Nothing else is stored as a push token. */
export const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[^\]\s]+\]$/;

export const SUGGESTION_CATEGORY = 'suggestion';
export const SUGGESTION_ACTIONS = {
  add: { id: 'add', label: 'Add reminder' },
  dismiss: { id: 'dismiss', label: 'Not now' },
} as const;

export type SuggestionAlertInput = {
  /** The reminder's own title. */
  title: string;
  dueDate: string | null;
  dueTime: string | null;
  itemType: ItemType;
  itemTitle: string | null;
  /** Today where the person is, YYYY-MM-DD. */
  today: string;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Part = 'morning' | 'afternoon' | 'evening' | 'night';

function partOf(time: string | null): Part | null {
  if (!isTime(time)) return null;
  const hour = Number(time.slice(0, 2));
  if (hour < 12) return 'morning';
  if (hour < 17) return 'afternoon';
  if (hour < 20) return 'evening';
  return 'night';
}

function when(dueDate: string, dueTime: string | null, today: string): string {
  const part = partOf(dueTime);
  if (dueDate === today) {
    if (!part) return 'today';
    return part === 'night' ? 'tonight' : `this ${part}`;
  }
  if (dueDate === addDays(today, 1)) return part ? `tomorrow ${part}` : 'tomorrow';
  const [year, month, date] = dueDate.split('-').map(Number);
  // Within the week a day is known by its name; further out, or already past, by its date.
  if (dueDate > today && dueDate <= addDays(today, 6)) {
    const name = WEEKDAYS[new Date(Date.UTC(year, month - 1, date)).getUTCDay()];
    return part ? `${name} ${part}` : name;
  }
  return `${MONTHS[month - 1]} ${date}`;
}

const SOURCES: Record<ItemType, string> = {
  note: 'the note you typed',
  screenshot: 'the screenshot you saved',
  photo: 'the photo you saved',
  document: 'the document you saved',
  chat: 'the AI chat you saved',
  reel: 'the video you saved',
  video: 'the video you saved',
  article: 'the page you saved',
  recording: 'your recording',
};

/** "Remind you Saturday morning?" and where Scribe found the date. */
export function suggestionAlert(input: SuggestionAlertInput): { title: string; body: string } {
  const title = isDay(input.dueDate) ? `Remind you ${when(input.dueDate, input.dueTime, input.today)}?` : 'Add a reminder?';
  const name = (input.itemTitle?.trim() || input.title).trim();
  // The quote closes with a full stop unless the title already ends a sentence.
  const quoted = `“${name}${/[.!?…]$/.test(name) ? '' : '.'}”`;
  return { title, body: `Scribe found a date in ${SOURCES[input.itemType] ?? 'something you saved'}, ${quoted}` };
}

export type SuggestionPush = {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  categoryId: typeof SUGGESTION_CATEGORY;
  data: { kind: 'suggestion'; reminderId: string; itemId: string | null };
};

/** One message per phone. Tokens that are not Expo's are left out. */
export function suggestionPush(tokens: readonly string[], alert: { title: string; body: string }, ids: { reminderId: string; itemId: string | null }): SuggestionPush[] {
  return tokens
    .filter((token) => EXPO_PUSH_TOKEN.test(token))
    .map((to) => ({ to, title: alert.title, body: alert.body, sound: 'default', categoryId: SUGGESTION_CATEGORY, data: { kind: 'suggestion', reminderId: ids.reminderId, itemId: ids.itemId } }));
}
