import { localDate } from '@scribe/shared/dates';
import type { ReminderRow } from '@scribe/shared/reminders';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { callCapture } from '@/lib/capture-api';
import { saveKey } from '@/lib/library';
import { queryClient } from '@/lib/query';
import { inheritAreas } from '@/lib/reminder-areas';
import { acceptOutcome, reminderFields, suggestionWrite, type ReminderPayload } from '@/lib/reminder-sheet-logic';
import { completeRow, createRow, patchRow, removeRow, reopenRow, undoComplete } from '@/lib/reminders-logic';
import { supabase } from '@/lib/supabase';

// The person's reminders (PRD 6.10): one cached list, read once, then kept current by live changes
// from the server and by the app's own changes, which show at once and go back if they fail.
// Alerts follow this list by themselves (see alerts.ts), so nothing here schedules one.

const COLUMNS = 'id,title,due_date,due_time,repeat_rule,flagged,status,source_item_id,created_via,completed_at,snoozed_until,created_at,goal_id,reminder_areas(area_id)';
/** How many finished reminders the Completed list keeps. */
const DONE_LIMIT = 200;

export const remindersKey = (userId: string | undefined) => ['reminders', userId] as const;
/** The same reminder as an Ask card reads it (ask.ts). */
const cardKey = (id: string) => ['reminder', id] as const;

type Fetched = Omit<ReminderRow, 'area_ids'> & { reminder_areas: { area_id: string }[] | null };
const shaped = ({ reminder_areas: areas, ...row }: Fetched): ReminderRow => ({ ...row, area_ids: (areas ?? []).map((link) => link.area_id) });

export async function fetchReminders(): Promise<ReminderRow[]> {
  const live = () => supabase.from('reminders').select(COLUMNS).is('deleted_at', null);
  const [open, done] = await Promise.all([
    live().in('status', ['open', 'suggested']).order('created_at').limit(1000),
    live().eq('status', 'done').order('completed_at', { ascending: false }).limit(DONE_LIMIT),
  ]);
  if (open.error) throw open.error;
  if (done.error) throw done.error;
  return [...(open.data as unknown as Fetched[]), ...(done.data as unknown as Fetched[])].map(shaped);
}

export function useReminders(userId: string | undefined) {
  return useQuery({ queryKey: remindersKey(userId), enabled: Boolean(userId), queryFn: fetchReminders });
}

const NONE: ReminderRow[] = [];
export const readReminders = (userId: string): ReminderRow[] => queryClient.getQueryData<ReminderRow[]>(remindersKey(userId)) ?? NONE;
export const refetchReminders = (userId: string) => queryClient.invalidateQueries({ queryKey: remindersKey(userId) });

// ------------------------------------------------------------------ today

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
export const todayNow = () => localDate(new Date(), zone());

/** Today's date and the time, kept right across midnight and across time away from the app. The time moves every half minute. */
export function useClock(): { today: string; now: number } {
  const [clock, setClock] = useState(() => ({ today: todayNow(), now: Date.now() }));
  useEffect(() => {
    const check = () => setClock({ today: todayNow(), now: Date.now() });
    const opened = AppState.addEventListener('change', (state) => state === 'active' && check());
    const timer = setInterval(check, 30_000);
    return () => {
      opened.remove();
      clearInterval(timer);
    };
  }, []);
  return clock;
}

// ------------------------------------------------------------------ changes

type Answer = { error: unknown };
const fine = (...answers: Answer[]) => answers.every((answer) => !answer.error);

/** `gone`: Add was pressed on a suggestion that had been taken back meanwhile (M13). Nothing was added, and trying again would not help. */
export type Undoable = { ok: boolean; undo: () => Promise<boolean>; gone?: true };
const never: Undoable = { ok: false, undo: async () => false };

/** Changes still on their way to the server. Live changes wait for them, so an older answer never replaces a newer tap. */
let sending = 0;
const stale = new Set<string>();

/** The other places a reminder is shown read it again: its card in Ask, and the save it came from. */
function touched(row: Pick<ReminderRow, 'id' | 'source_item_id'> | undefined) {
  if (!row) return;
  void queryClient.invalidateQueries({ queryKey: cardKey(row.id) });
  if (row.source_item_id) void queryClient.invalidateQueries({ queryKey: saveKey(row.source_item_id) });
}

/** Shows a change, sends it, and puts the list back as it was if the server refuses it. */
async function attempt(userId: string, next: (rows: ReminderRow[]) => ReminderRow[], send: () => PromiseLike<boolean>): Promise<boolean> {
  const key = remindersKey(userId);
  void queryClient.cancelQueries({ queryKey: key });
  const before = readReminders(userId);
  queryClient.setQueryData<ReminderRow[]>(key, next(before));
  sending += 1;
  let ok = false;
  try {
    ok = await send();
  } catch {
    ok = false;
  }
  sending -= 1;
  if (!ok) queryClient.setQueryData(key, before);
  if (sending === 0 && (stale.delete(userId) || !ok)) void refetchReminders(userId);
  return ok;
}

const fields = reminderFields;

/** Puts the reminder in exactly these Areas. */
async function fileReminder(userId: string, id: string, areaIds: readonly string[]): Promise<boolean> {
  const removal = supabase.from('reminder_areas').delete().eq('reminder_id', id);
  const [removed, added] = await Promise.all([
    areaIds.length > 0 ? removal.not('area_id', 'in', `(${areaIds.join(',')})`) : removal,
    areaIds.length > 0
      ? supabase.from('reminder_areas').upsert(areaIds.map((area_id) => ({ reminder_id: id, area_id, user_id: userId })), { onConflict: 'reminder_id,area_id' })
      : Promise.resolve({ error: null }),
  ]);
  return fine(removed, added);
}

const sameAreas = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** A new reminder. `undo` takes it away again. */
export async function createReminder(userId: string, payload: ReminderPayload): Promise<Undoable & { id: string }> {
  const id = Crypto.randomUUID();
  const ok = await attempt(
    userId,
    (rows) => createRow(rows, { ...payload, id }, new Date().toISOString()),
    async () => {
      const made = await supabase.from('reminders').insert({ id, ...fields(payload), source_item_id: payload.source_item_id, status: 'open', created_via: 'manual' });
      if (made.error) return false;
      return payload.area_ids.length === 0 || fileReminder(userId, id, payload.area_ids);
    },
  );
  // A reminder made from a save takes that save's goal in the database. One typed by hand is read
  // for the goal it helps (PRD 11); the answer arrives with the live feed, and it is fine if none does.
  if (ok && !payload.source_item_id) void callCapture({ action: 'tag_reminder', id });
  const undo = async () => (await deleteReminder(userId, id)).ok;
  return { ok, undo, id };
}

/**
 * Saves the sheet's changes to a reminder. A suggestion that is edited from the card after a
 * capture becomes a real reminder in the same step (`accept`). `undo` puts it back as it was.
 */
export async function updateReminder(userId: string, id: string, payload: ReminderPayload, options: { accept?: boolean } = {}): Promise<Undoable> {
  const before = readReminders(userId).find((row) => row.id === id);
  let gone = false;
  const send = async (next: ReminderPayload, status: ReminderRow['status'], areasBefore: readonly string[] | null) => {
    // Add on a suggestion writes the sheet's fields and makes it a reminder in one statement.
    // The suggestion may have been taken back since the sheet opened (M13): then no row is
    // written, nothing is filed, and the person is told it is gone, not that it was added.
    const saved = await supabase.from('reminders').update(options.accept ? suggestionWrite(next) : { ...fields(next), status, snoozed_until: null }).eq('id', id).select('id');
    if (saved.error) return false;
    if (options.accept && acceptOutcome(saved) === 'gone') {
      gone = true;
      return false;
    }
    return (areasBefore !== null && sameAreas(areasBefore, next.area_ids)) || fileReminder(userId, id, next.area_ids);
  };
  /** A suggestion that is gone leaves the list, wherever it was read from. */
  const whenGone = (): Undoable => {
    queryClient.setQueryData<ReminderRow[]>(remindersKey(userId), (rows) => rows?.filter((row) => row.id !== id));
    void refetchReminders(userId);
    return { ...never, gone: true };
  };
  const status = options.accept ? 'open' : (before?.status ?? 'open');

  if (!before) {
    // Not in the list yet (a suggestion made seconds ago): written straight through, then read.
    const ok = await send(payload, status, null).then((sent) => sent, () => false);
    void refetchReminders(userId);
    touched({ id, source_item_id: payload.source_item_id });
    if (gone) return whenGone();
    return ok ? { ok, undo: async () => (await supabase.from('reminders').update({ status: 'suggested' }).eq('id', id), refetchReminders(userId), true) } : never;
  }

  const ok = await attempt(
    userId,
    (rows) => patchRow(rows, id, { ...fields(payload), area_ids: [...payload.area_ids], status, snoozed_until: null }),
    () => send(payload, status, before.area_ids),
  );
  touched(before);
  if (gone) return whenGone();
  const was: ReminderPayload = { title: before.title, due_date: before.due_date, due_time: before.due_time, repeat_rule: before.repeat_rule, flagged: before.flagged, area_ids: before.area_ids, source_item_id: before.source_item_id };
  const undo = async () => {
    const back = await attempt(
      userId,
      (rows) => rows.map((row) => (row.id === id ? before : row)),
      async () => {
        const saved = await supabase.from('reminders').update({ ...fields(was), status: before.status, snoozed_until: before.snoozed_until }).eq('id', id);
        return !saved.error && (sameAreas(was.area_ids, payload.area_ids) || fileReminder(userId, id, was.area_ids));
      },
    );
    touched(before);
    return back;
  };
  return { ok, undo };
}

/**
 * The check. A one-off is finished. A repeat moves on to its next day and leaves a finished copy
 * of the occurrence behind (`advance_reminder` does both at once). `undo` puts everything back.
 */
export async function completeReminder(userId: string, id: string, today = todayNow()): Promise<Undoable> {
  const before = readReminders(userId).find((row) => row.id === id);
  if (!before || before.status !== 'open') return never;
  const at = { now: new Date().toISOString(), today, completionId: Crypto.randomUUID() };
  const { advanced } = completeRow([before], id, at);
  const ok = await attempt(
    userId,
    (rows) => completeRow(rows, id, at).rows,
    async () => {
      if (advanced) {
        const moved = await supabase.rpc('advance_reminder', { p_id: id, p_next: advanced.next, p_completion: advanced.completionId });
        return !moved.error && moved.data === true;
      }
      return fine(await supabase.from('reminders').update({ status: 'done', completed_at: at.now, snoozed_until: null }).eq('id', id));
    },
  );
  touched(before);
  const undo = async () => {
    const back = await attempt(
      userId,
      (rows) => undoComplete(rows, before, advanced),
      async () => {
        if (!advanced) return fine(await supabase.from('reminders').update({ status: 'open', completed_at: null, snoozed_until: before.snoozed_until }).eq('id', id));
        return fine(
          await supabase.from('reminders').update({ due_date: before.due_date, snoozed_until: before.snoozed_until }).eq('id', id),
          await supabase.from('reminders').delete().eq('id', advanced.completionId),
        );
      },
    );
    touched(before);
    return back;
  };
  return { ok, undo };
}

/** The check on a finished reminder: it is open again. `undo` finishes it once more. */
export async function reopenReminder(userId: string, id: string): Promise<Undoable> {
  const before = readReminders(userId).find((row) => row.id === id);
  if (!before || before.status !== 'done') return never;
  const ok = await attempt(
    userId,
    (rows) => reopenRow(rows, id),
    async () => fine(await supabase.from('reminders').update({ status: 'open', completed_at: null }).eq('id', id)),
  );
  touched(before);
  const undo = async () => {
    const back = await attempt(
      userId,
      (rows) => rows.map((row) => (row.id === id ? before : row)),
      async () => fine(await supabase.from('reminders').update({ status: 'done', completed_at: before.completed_at }).eq('id', id)),
    );
    touched(before);
    return back;
  };
  return { ok, undo };
}

/**
 * Deletes a reminder. One that was set from an item on a save lets go of that item, so its
 * "Remind me" is unset there. `undo` brings it back, with the item.
 */
export async function deleteReminder(userId: string, id: string): Promise<Undoable> {
  const before = readReminders(userId).find((row) => row.id === id);
  let actionableIds: string[] = [];
  const ok = await attempt(
    userId,
    (rows) => removeRow(rows, id),
    async () => {
      const gone = await supabase.from('reminders').update({ deleted_at: new Date().toISOString() }).eq('id', id);
      if (gone.error) return false;
      const freed = await supabase.from('actionables').update({ reminder_id: null }).eq('reminder_id', id).select('id');
      actionableIds = ((freed.data as { id: string }[] | null) ?? []).map((row) => row.id);
      return true;
    },
  );
  touched(before ?? { id, source_item_id: null });
  const undo = async () => {
    if (!before) return false;
    const back = await attempt(
      userId,
      (rows) => (rows.some((row) => row.id === id) ? rows : [...rows, before]),
      async () => {
        const restored = await supabase.from('reminders').update({ deleted_at: null }).eq('id', id);
        if (restored.error) return false;
        return actionableIds.length === 0 || fine(await supabase.from('actionables').update({ reminder_id: id }).in('id', actionableIds));
      },
    );
    touched(before);
    return back;
  };
  return { ok, undo };
}

/** Add on a suggestion: it becomes a real reminder. `undo` makes it a suggestion again. */
export async function acceptSuggestion(userId: string, id: string): Promise<Undoable> {
  const before = readReminders(userId).find((row) => row.id === id);
  let gone = false;
  const set = (status: ReminderRow['status']) => async () => {
    const ok = await attempt(
      userId,
      (rows) => patchRow(rows, id, { status }),
      async () => {
        const sent = await supabase.from('reminders').update({ status }).eq('id', id).select('id');
        // Taken back since it was shown (M13: its save was moved, or read with a new note): nothing to add.
        if (status === 'open' && acceptOutcome(sent) === 'gone') {
          gone = true;
          return false;
        }
        // A reminder from a save is filed under the save's Areas; the live feed brings them back here.
        if (!sent.error && status === 'open') await inheritAreas(id);
        return !sent.error;
      },
    );
    touched(before ?? { id, source_item_id: null });
    if (ok) void refetchReminders(userId);
    return ok;
  };
  const ok = await set('open')();
  if (gone) {
    queryClient.setQueryData<ReminderRow[]>(remindersKey(userId), (rows) => rows?.filter((row) => row.id !== id));
    return { ok: false, undo: async () => false, gone: true };
  }
  return { ok, undo: set('suggested') };
}

/** Dismiss on a suggestion: it is not offered again. `undo` offers it again (M17). */
export async function dismissSuggestion(userId: string, id: string): Promise<Undoable> {
  const set = (status: 'dismissed' | 'suggested') => () =>
    attempt(
      userId,
      (rows) => patchRow(rows, id, { status }),
      // Undo only brings back what this dismissed: a suggestion added or changed meanwhile stays as it is.
      async () => fine(await supabase.from('reminders').update({ status }).eq('id', id).eq('status', status === 'suggested' ? 'dismissed' : 'suggested')),
    );
  return { ok: await set('dismissed')(), undo: set('suggested') };
}

/** "In an hour" on an alert: the reminder stays due when it was, and alerts again at `until`. */
export function snoozeReminder(userId: string, id: string, until: string): Promise<boolean> {
  return attempt(
    userId,
    (rows) => patchRow(rows, id, { snoozed_until: until }),
    async () => fine(await supabase.from('reminders').update({ snoozed_until: until }).eq('id', id)),
  );
}

// ------------------------------------------------------------------ live changes

/**
 * Reminders change in several places: this tab, a save's "Remind me", an Ask card, another phone.
 * Whatever changed one, the list is read again, and so are the card and the save that show it.
 */
export function useRemindersRealtime(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const reread = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (sending > 0) stale.add(userId);
        else void refetchReminders(userId);
      }, 250);
    };
    const changed = (payload: { new: unknown; old: unknown }) => {
      const row = { ...(payload.old as Partial<ReminderRow>), ...(payload.new as Partial<ReminderRow>) };
      if (typeof row.id === 'string') touched({ id: row.id, source_item_id: row.source_item_id ?? null });
      reread();
    };
    const channel = supabase
      .channel(`reminders:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reminders', filter: `user_id=eq.${userId}` }, changed)
      // Removals carry only the row's key, so they cannot be filtered by owner; RLS still decides who hears them.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'reminder_areas' }, reread)
      .subscribe((status) => {
        // Anything that changed while the feed was down is picked up by reading again.
        if (status === 'SUBSCRIBED') reread();
      });
    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [userId]);
}
