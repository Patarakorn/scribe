import { localDate } from '@scribe/shared/dates';
import { useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useId, useSyncExternalStore } from 'react';

import { saveKey } from '@/lib/library';
import { locateItemPlaces } from '@/lib/place-resolver';
import { applyPlaceChange, pendingItemIds, type PlaceChange, type SavedPlace } from '@/lib/places-logic';
import { queryClient } from '@/lib/query';
import { inheritAreas } from '@/lib/reminder-areas';
import { placeReminder, type PlaceReminder, type SaveDetail, type SaveReminder } from '@/lib/save-logic';
import { supabase } from '@/lib/supabase';

// Every saved place (PRD 7.9), for an Area's map and for Places: read once, kept current by live
// changes, and read again whenever one of the maps comes back into view. A place gets its
// coordinates on the phone, so the list fills in while a map is open.

export const PLACE_COLUMNS = 'id,item_id,ord,name,neighborhood,address,note,lat,lng,geocode_status,t_seconds,city,merge_id,user_edited';
/** As many as one answer from the server holds. */
const PLACE_LIMIT = 1000;

export const placesKey = (userId: string | undefined) => ['places', userId] as const;

async function fetchPlaces(): Promise<SavedPlace[]> {
  const { data, error } = await supabase.from('places').select(PLACE_COLUMNS).is('removed_at', null).order('created_at').order('ord').limit(PLACE_LIMIT);
  if (error) throw error;
  return data as SavedPlace[];
}

/**
 * The person's places, whatever save they are in. Which of them a map shows is decided by the
 * library the app already holds (`shownPlaces`), so the places of a deleted save never appear.
 */
export function usePlaces(userId: string | undefined) {
  const query = useQuery({ queryKey: placesKey(userId), enabled: Boolean(userId), queryFn: fetchPlaces });
  // Two maps can be open under one another; each listens on a channel of its own.
  const mount = useId();

  useEffect(() => {
    if (!userId) return;
    const key = placesKey(userId);
    const channel = supabase
      .channel(`places:${userId}:${mount}`)
      // No filter by owner: a removal carries only the row's key. RLS decides who hears what.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'places' }, (payload) => {
        const change = { eventType: payload.eventType, new: payload.new ?? {}, old: payload.old ?? {} } as PlaceChange;
        // Before the first read has answered there is nothing to patch; that read will include the change.
        queryClient.setQueryData<readonly SavedPlace[]>(key, (places) => (places ? applyPlaceChange(places, change) : places));
      })
      .subscribe((status) => {
        // Anything that changed while the feed was down is picked up by reading again.
        if (status === 'SUBSCRIBED') void queryClient.invalidateQueries({ queryKey: key });
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId, mount]);

  // Coming back from a save, or from another tab: what changed meanwhile is read again. A read
  // already on its way is left to finish, as when the map has only just opened.
  useFocusEffect(
    useCallback(() => {
      if (userId) void queryClient.invalidateQueries({ queryKey: placesKey(userId) }, { cancelRefetch: false });
    }, [userId]),
  );

  return query;
}

// Finding places is one line of work for the whole app: Apple limits how often Maps may be asked,
// so saves are looked at one after another, whichever map asked for them.
const looking = new Set<string>();
const watchers = new Set<() => void>();
let line: Promise<unknown> = Promise.resolve();

const tell = () => watchers.forEach((watcher) => watcher());
const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};

function locate(userId: string, itemIds: readonly string[]) {
  for (const itemId of itemIds) {
    if (looking.has(itemId)) continue;
    looking.add(itemId);
    line = line
      .then(() => locateItemPlaces(itemId))
      .catch(() => 0)
      .then(() => {
        looking.delete(itemId);
        // The feed should have said so already; this is for a feed that was down, and for the save's own page.
        void queryClient.invalidateQueries({ queryKey: placesKey(userId) });
        void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
        tell();
      });
  }
  tell();
}

/**
 * Finds the places a map shows that have never been looked for, with the resolver a save's own
 * map uses. What it finds arrives through the live feed. True while it is looking. A place that
 * could not be asked about (no connection) is asked about again when a map next opens.
 */
export function useLocatePlaces(userId: string | undefined, places: readonly SavedPlace[]): boolean {
  const waiting = pendingItemIds(places).join(',');
  useEffect(() => {
    if (userId && waiting !== '') locate(userId, waiting.split(','));
  }, [userId, waiting]);
  const busy = useSyncExternalStore(watch, () => looking.size > 0);
  return busy && waiting !== '';
}

// ---------------------------------------------------------------- "Remind me" on a place's card

const REMINDER_COLUMNS = 'id,title,due_date,due_time,status,created_via';

/** A save's reminders, as a place's card reads them. */
export const placeRemindersKey = (itemId: string) => ['place-reminders', itemId] as const;
const remindersKey = placeRemindersKey;

/** A save's reminders: the ones "Remind me" looks at, without the save's page being open. */
async function fetchReminders(itemId: string): Promise<SaveReminder[]> {
  const { data, error } = await supabase.from('reminders').select(REMINDER_COLUMNS).eq('source_item_id', itemId).is('deleted_at', null);
  if (error) throw error;
  return data as SaveReminder[];
}

/** The same rule as on a save's own map (`placeReminder`), which reads nothing of the save but its reminders. */
const stateOf = (reminders: SaveReminder[], placeName: string, today: string): PlaceReminder => placeReminder({ reminders } as SaveDetail, placeName, today);

export const today = () => localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

/** What a place's "Remind me" button says: "Remind me" until its save's reminders are known, then the time once set. */
export function usePlaceReminder(itemId: string, placeName: string): PlaceReminder {
  // Read again each time a card opens: the reminder may have been set, or taken away, on the save's page.
  const query = useQuery({ queryKey: remindersKey(itemId), queryFn: () => fetchReminders(itemId), staleTime: 0 });
  return stateOf(query.data ?? [], placeName, today());
}

/**
 * "Remind me" on a place's card on an Area's map or on Places: sets a reminder to go there, or
 * takes it away again. The same reminder a save's own map makes: "Go to {place}", by hand, for
 * that save, at the time Scribe suggested for the save when it has one. `label` is that time.
 */
export async function toggleSavedPlaceReminder(itemId: string, placeName: string): Promise<{ ok: boolean; set: boolean; label: string }> {
  const key = remindersKey(itemId);
  const day = today();
  let before: SaveReminder[];
  try {
    // Asked for now, so the button acts on what is true and not on what the card last read.
    before = await queryClient.fetchQuery({ queryKey: key, queryFn: () => fetchReminders(itemId), staleTime: 0 });
  } catch {
    return { ok: false, set: false, label: '' };
  }
  const state = stateOf(before, placeName, day);
  // The change shows at once and goes back if the server refuses it.
  const show = (rows: SaveReminder[]) => queryClient.setQueryData<SaveReminder[]>(key, rows);
  // The save's own page reads its reminders again when it is next looked at.
  const done = () => void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });

  if (state.set && state.reminderId) {
    const reminderId = state.reminderId;
    show(before.filter((entry) => entry.id !== reminderId));
    const sent = await supabase.from('reminders').update({ deleted_at: new Date().toISOString() }).eq('id', reminderId);
    if (sent.error) {
      show(before);
      return { ok: false, set: false, label: '' };
    }
    done();
    return { ok: true, set: false, label: '' };
  }

  const reminder: SaveReminder = { id: Crypto.randomUUID(), title: state.title, due_date: state.due_date, due_time: state.due_time, status: 'open', created_via: 'manual' };
  const after = [...before, reminder];
  show(after);
  const made = await supabase.from('reminders').insert({ ...reminder, source_item_id: itemId });
  if (made.error) {
    show(before);
    return { ok: false, set: true, label: '' };
  }
  void inheritAreas(reminder.id);
  done();
  return { ok: true, set: true, label: stateOf(after, placeName, day).label };
}
