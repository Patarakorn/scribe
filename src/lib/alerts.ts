import { shortDate } from '@scribe/shared/dates';
import { SUGGESTION_ACTIONS, SUGGESTION_CATEGORY } from '@scribe/shared/push';
import { ALERT_PREFIX, diffAlerts, planAlerts, type AlertKind, type AlertSource, type ReminderRow } from '@scribe/shared/reminders';
import * as Notifications from 'expo-notifications';
import { AppState } from 'react-native';

import { E2E } from '@/lib/env';
import { readLibrary } from '@/lib/library';
import type { Profile } from '@/lib/profile';
import { queryClient } from '@/lib/query';
import { acceptSuggestion, completeReminder, dismissSuggestion, fetchReminders, refetchReminders, remindersKey, snoozeReminder, todayNow } from '@/lib/reminders';
import { inTurn, sourceNoun } from '@/lib/reminders-logic';
import { storage } from '@/lib/storage';
import { supabase } from '@/lib/supabase';

// Alerts for due reminders (PRD 6.10). They are local notifications that follow the list of
// reminders: whenever the list, the "Alert me" switch or the day changes, what should be waiting
// on the phone is worked out again (`planAlerts`) and the difference is applied. Nothing else in
// the app schedules or cancels an alert.
//
// The buttons on an alert reach this file whether the app is open, in the background, or was
// closed: iOS starts the app for them without showing it. So the listener is set as this file
// loads, not from a screen.

const HOUR = 60 * 60 * 1000;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

// Category names may not contain ":" or "-".
const CATEGORY: Record<AlertKind, string> = { list: 'reminder_list', save: 'reminder_save', plain: 'reminder_plain' };
const SAMPLE_ID = 'sample-alert';
const ACTION = { done: 'done', hour: 'hour', open: 'open', add: SUGGESTION_ACTIONS.add.id, dismiss: SUGGESTION_ACTIONS.dismiss.id } as const;

const KEYS = { handled: 'alerts:handled', queue: 'alerts:queue', asked: 'alerts:asked' };
/** Ends the id of an alert set by "In an hour" while its snooze is still waiting to be saved. */
const LATER_SUFFIX = ':later';

type AlertData = { reminderId?: string; itemId?: string | null; sample?: boolean; /** Set by the server on the alert for a suggested reminder (packages/shared/src/push.ts). */ kind?: string };

/** The alert for a suggested reminder comes from the server, so it is known by what it carries, not by its name. */
const isSuggestion = (data: AlertData): data is AlertData & { reminderId: string } => data.kind === 'suggestion' && typeof data.reminderId === 'string';

// ------------------------------------------------------------------ permission

export type AlertPermission = 'granted' | 'ask' | 'denied';

export async function alertPermission(): Promise<AlertPermission> {
  try {
    const status = await Notifications.getPermissionsAsync();
    if (status.granted) return 'granted';
    return status.canAskAgain && status.status === 'undetermined' ? 'ask' : 'denied';
  } catch {
    return 'denied';
  }
}

/** The system's own question. Only asked after the app's own (the pre-prompt). */
export async function requestAlertPermission(): Promise<boolean> {
  try {
    const status = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
    if (status.granted) syncAlerts();
    return status.granted;
  } catch {
    return false;
  }
}

/** The app asks by itself once, the first time a reminder with a day is added. After that only from Profile. */
export const askedForAlerts = () => storage.getBoolean(KEYS.asked) === true;
export const rememberAsked = () => storage.set(KEYS.asked, true);

// What was answered on an alert with no connection waits here until it can be saved.
type Queued = { action: 'done' | 'hour' | 'add' | 'dismiss'; reminderId: string; at: number };

const readQueue = (): Queued[] => {
  try {
    return JSON.parse(storage.getString(KEYS.queue) ?? '[]') as Queued[];
  } catch {
    return [];
  }
};
const writeQueue = (queue: Queued[]) => storage.set(KEYS.queue, JSON.stringify(queue));

// ------------------------------------------------------------------ keeping the phone's alerts right

/** How many items each list save has, as last read: "Eight items from the screenshot…". */
const itemCounts = new Map<string, number>();

async function readItemCounts(itemIds: string[]) {
  if (itemIds.length === 0) return;
  const { data, error } = await supabase.from('actionables').select('item_id').in('item_id', itemIds);
  if (error) return;
  for (const id of itemIds) itemCounts.set(id, 0);
  for (const row of data as { item_id: string }[]) itemCounts.set(row.item_id, (itemCounts.get(row.item_id) ?? 0) + 1);
}

async function cancelOurs() {
  const waiting = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(waiting.filter((entry) => entry.identifier.startsWith(ALERT_PREFIX)).map((entry) => Notifications.cancelScheduledNotificationAsync(entry.identifier)));
}

async function reconcile() {
  const session = (await supabase.auth.getSession()).data.session;
  // Signed out: nobody's reminders may alert on this phone.
  if (!session) return cancelOurs();
  const userId = session.user.id;
  const rows = queryClient.getQueryData<ReminderRow[]>(remindersKey(userId));
  // Not read yet: what is waiting stays as it is until it has been.
  if (!rows) return;
  if ((await alertPermission()) !== 'granted') return;

  const alertsOn = queryClient.getQueryData<Profile>(['profile', userId])?.settings.alerts_on !== false;
  const library = readLibrary(userId);
  const open = rows.filter((row) => row.status === 'open' && row.due_date);
  const sourceItems = [...new Set(open.map((row) => row.source_item_id).filter((id): id is string => Boolean(id)))]
    .map((id) => library.items.find((item) => item.id === id))
    .filter((item) => item !== undefined);
  const lists = sourceItems.filter((item) => item.view === 'list').map((item) => item.id);
  if (alertsOn) await readItemCounts(lists);

  const sources: Record<string, AlertSource> = {};
  for (const item of sourceItems) {
    const list = item.view === 'list';
    sources[item.id] = { noun: sourceNoun(item.type), savedOn: shortDate(new Date(item.captured_at), zone()), items: list ? (itemCounts.get(item.id) ?? 0) : 0, list };
  }

  const planned = planAlerts(rows, sources, { now: Date.now(), timeZone: zone(), today: todayNow(), alertsOn });
  const waiting = await Notifications.getAllScheduledNotificationsAsync();
  const { cancel, add } = diffAlerts(planned, waiting.map((entry) => entry.identifier));
  // An "In an hour" that could not be saved yet (no connection) keeps the alert it set for itself.
  const held = new Set(readQueue().filter((entry) => entry.action === 'hour').map((entry) => `${ALERT_PREFIX}${entry.reminderId}:${entry.at + HOUR}${LATER_SUFFIX}`));
  await Promise.all(cancel.filter((id) => !held.has(id)).map((id) => Notifications.cancelScheduledNotificationAsync(id)));
  for (const alert of add) {
    const data: AlertData = { reminderId: alert.reminderId, itemId: alert.itemId };
    await Notifications.scheduleNotificationAsync({
      identifier: alert.id,
      content: { title: alert.title, body: alert.body, sound: 'default', categoryIdentifier: CATEGORY[alert.kind], data },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(alert.at) },
    });
  }

  // An alert already shown for a reminder that is finished or gone leaves Notification Center too.
  const live = new Set(alertsOn ? open.map((row) => row.id) : []);
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    shown
      .filter((entry) => entry.request.identifier.startsWith(ALERT_PREFIX) && !live.has(String((entry.request.content.data as AlertData).reminderId)))
      .map((entry) => Notifications.dismissNotificationAsync(entry.request.identifier)),
  );
  // And a suggestion that was answered in the app no longer asks from the lock screen.
  const asking = new Set(rows.filter((row) => row.status === 'suggested').map((row) => row.id));
  await Promise.all(
    shown
      .filter((entry) => {
        const data = (entry.request.content.data ?? {}) as AlertData;
        return isSuggestion(data) && !asking.has(data.reminderId);
      })
      .map((entry) => Notifications.dismissNotificationAsync(entry.request.identifier)),
  );
}

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;

async function run() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    await reconcile();
  } catch {
    // Nothing to tell the person: the next change, or the next time the app opens, tries again.
  }
  running = false;
  if (again) {
    again = false;
    void run();
  }
}

/** Account deletion: nothing waits to ring and nothing stays on the lock screen. */
export function clearAlerts() {
  if (timer) clearTimeout(timer);
  void Notifications.cancelAllScheduledNotificationsAsync().catch(() => undefined);
  void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

/** Brings the phone's waiting alerts in line with the reminders. Safe to call often. */
export function syncAlerts() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void run(), 300);
}

// ------------------------------------------------------------------ the buttons on an alert

/** Makes sure the list is in memory: the app may have been started just for this button. */
async function loadReminders(userId: string): Promise<boolean> {
  try {
    await queryClient.fetchQuery({ queryKey: remindersKey(userId), queryFn: fetchReminders, staleTime: 0 });
    return true;
  } catch {
    return queryClient.getQueryData(remindersKey(userId)) !== undefined;
  }
}

async function apply(userId: string, entry: Queued): Promise<boolean> {
  const row = queryClient.getQueryData<ReminderRow[]>(remindersKey(userId))?.find((reminder) => reminder.id === entry.reminderId);
  if (entry.action === 'add' || entry.action === 'dismiss') {
    // Added, dismissed or deleted since the alert was sent: there is nothing left to do.
    if (!row || row.status !== 'suggested') return true;
    return entry.action === 'add' ? (await acceptSuggestion(userId, row.id)).ok : (await dismissSuggestion(userId, row.id)).ok;
  }
  // Finished, deleted or dismissed since the alert was made: there is nothing left to do.
  if (!row || row.status !== 'open') return true;
  if (entry.action === 'done') return (await completeReminder(userId, row.id)).ok;
  const until = entry.at + HOUR;
  return until <= Date.now() ? true : snoozeReminder(userId, row.id, new Date(until).toISOString());
}

/** Done and In an hour. What cannot be saved now (no connection) is kept and sent when the app next opens. */
async function act(entry: Queued) {
  const session = (await supabase.auth.getSession()).data.session;
  if (!session) return;
  const ok = (await loadReminders(session.user.id)) && (await apply(session.user.id, entry).catch(() => false));
  if (ok) return syncAlerts();
  writeQueue([...readQueue(), entry]);
  // The hour still counts from now, connection or not.
  if (entry.action === 'hour') await ringAgain(entry);
}

async function ringAgain(entry: Queued) {
  const waiting = await Notifications.getAllScheduledNotificationsAsync();
  const presented = await Notifications.getPresentedNotificationsAsync();
  const like = [...presented.map((shown) => shown.request), ...waiting].find((request) => (request.content.data as AlertData).reminderId === entry.reminderId);
  if (!like) return;
  await Notifications.scheduleNotificationAsync({
    identifier: `${ALERT_PREFIX}${entry.reminderId}:${entry.at + HOUR}${LATER_SUFFIX}`,
    content: { title: like.content.title ?? '', body: like.content.body ?? '', sound: 'default', categoryIdentifier: like.content.categoryIdentifier ?? CATEGORY.plain, data: like.content.data },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(entry.at + HOUR) },
  });
}

async function flushQueue() {
  const queue = readQueue();
  if (queue.length === 0) return;
  const session = (await supabase.auth.getSession()).data.session;
  if (!session) return writeQueue([]);
  if (!(await loadReminders(session.user.id))) return;
  const left: Queued[] = [];
  for (const entry of queue) if (!(await apply(session.user.id, entry).catch(() => false))) left.push(entry);
  writeQueue(left);
}

/**
 * Where an alert's "Open list" (or a tap on the alert) leads: the save it came from, or today's
 * reminders. A tap on a suggested reminder's alert leads to Reminders, where its card is.
 */
export type OpenRequest = { itemId: string | null; suggestions?: true };

let pendingOpen: OpenRequest | null = null;
let opener: ((request: OpenRequest) => void) | null = null;

/** The tabs listen here once they are on screen. A request made before that is handed over then. */
export function onAlertOpen(listener: (request: OpenRequest) => void): () => void {
  opener = listener;
  if (pendingOpen) {
    const request = pendingOpen;
    pendingOpen = null;
    listener(request);
  }
  return () => {
    if (opener === listener) opener = null;
  };
}

function respond(response: Notifications.NotificationResponse) {
  const request = response.notification.request;
  answer({ identifier: request.identifier, data: (request.content.data ?? {}) as AlertData, action: response.actionIdentifier, date: response.notification.date });
  Notifications.clearLastNotificationResponse();
}

type Answer = { identifier: string; data: AlertData; action: string; date: number };

function answer({ identifier, data, action, date }: Answer) {
  const sample = identifier === SAMPLE_ID || data.sample === true;
  const suggestion = isSuggestion(data);
  if (!sample && !suggestion && !identifier.startsWith(ALERT_PREFIX)) return;

  // The same answer can arrive twice: from the listener, and as "the last one" when the app starts.
  const key = `${identifier}|${action}|${date}`;
  if (storage.getString(KEYS.handled) === key) return;
  storage.set(KEYS.handled, key);

  if (suggestion) {
    // "Add reminder" and "Not now" are answered without the app being opened (Notifications · lock screen).
    if (action === ACTION.add || action === ACTION.dismiss) return void act({ action, reminderId: data.reminderId, at: Date.now() });
    const open: OpenRequest = { itemId: null, suggestions: true };
    if (opener) opener(open);
    else pendingOpen = open;
    return;
  }

  if (action === ACTION.done || action === ACTION.hour) {
    if (!sample && data.reminderId) void act({ action, reminderId: data.reminderId, at: Date.now() });
    return;
  }
  const open: OpenRequest = { itemId: sample ? null : (data.itemId ?? null) };
  if (opener) opener(open);
  else pendingOpen = open;
}

/**
 * Test builds only: answers the alert for a suggested reminder as the system would after a tap on
 * "Add reminder", "Not now" or the alert itself. A simulator in a screen test cannot be sent a push.
 */
export function answerSuggestionForTest(reminderId: string, itemId: string | null, tapped: 'add' | 'dismiss' | 'open') {
  if (!E2E) return;
  const action = tapped === 'open' ? Notifications.DEFAULT_ACTION_IDENTIFIER : ACTION[tapped];
  answer({ identifier: `e2e-suggestion-${reminderId}`, data: { kind: 'suggestion', reminderId, itemId }, action, date: Date.now() });
}

// ------------------------------------------------------------------ "See how they look"

export const SAMPLE_SECONDS = 5;

/** A sample of a due reminder, a few seconds from now, with the same three buttons. They do nothing. */
export async function sendSampleAlert(): Promise<boolean> {
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: SAMPLE_ID,
      content: {
        title: 'Buy hot pot groceries',
        body: 'Due at 6:00 PM. Eight items from the note you screenshotted on Dec 18.',
        sound: 'default',
        categoryIdentifier: CATEGORY.list,
        data: { sample: true } satisfies AlertData,
      },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: SAMPLE_SECONDS },
    });
    return true;
  } catch {
    return false;
  }
}
// ------------------------------------------------------------------ set up, once, as the app starts

const button = (identifier: string, buttonTitle: string, opensAppToForeground: boolean) => ({ identifier, buttonTitle, options: { opensAppToForeground } });
const DONE = button(ACTION.done, 'Done', false);
const LATER = button(ACTION.hour, 'In an hour', false);

let started = false;

export function startAlerts() {
  if (started || process.env.EXPO_OS === 'web') return;
  started = true;

  // A reminder that comes due while the app is open still shows. (Not during the screen tests: a
  // banner over the top of the screen would take the taps meant for the buttons under it.)
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      // A suggestion that arrives while Scribe is in front is already on screen as a card: nothing is shown over it.
      if (isSuggestion((notification.request.content.data ?? {}) as AlertData)) return { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };
      return { shouldShowBanner: !E2E, shouldShowList: true, shouldPlaySound: !E2E, shouldSetBadge: false };
    },
  });

  // One at a time. Each call reads the button sets the phone holds and writes them back with its
  // own added, so three started together leave only the last one written.
  void inTurn([
    () => Notifications.setNotificationCategoryAsync(CATEGORY.list, [DONE, LATER, button(ACTION.open, 'Open list', true)]),
    () => Notifications.setNotificationCategoryAsync(CATEGORY.save, [DONE, LATER, button(ACTION.open, 'Open save', true)]),
    () => Notifications.setNotificationCategoryAsync(CATEGORY.plain, [DONE, LATER]),
    () => Notifications.setNotificationCategoryAsync(SUGGESTION_CATEGORY, [button(ACTION.add, SUGGESTION_ACTIONS.add.label, false), button(ACTION.dismiss, SUGGESTION_ACTIONS.dismiss.label, false)]),
  ]);

  Notifications.addNotificationResponseReceivedListener(respond);
  try {
    const last = Notifications.getLastNotificationResponse();
    if (last) respond(last);
  } catch {
    // No answer waiting.
  }

  // Every change to the reminders or to the person's settings, from anywhere, is followed.
  queryClient.getQueryCache().subscribe((event) => {
    const name = event.query.queryKey[0];
    if (name !== 'reminders' && name !== 'profile' && name !== 'library') return;
    if (event.type === 'removed' || (event.type === 'updated' && event.action.type === 'success')) syncAlerts();
  });
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') void cancelOurs().catch(() => undefined);
  });

  // Coming back to the app: what was answered without a connection is sent, the list is read again
  // (another phone may have changed it), and the coming times of repeats are topped up.
  const opened = async () => {
    await flushQueue().catch(() => undefined);
    const session = (await supabase.auth.getSession()).data.session;
    if (session && queryClient.getQueryData(remindersKey(session.user.id))) void refetchReminders(session.user.id);
    syncAlerts();
  };
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void opened();
  });
  if (AppState.currentState === 'active') void opened();
}
