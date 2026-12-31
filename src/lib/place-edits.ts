import { refetchLibrary, saveKey } from '@/lib/library';
import type { MapPlace } from '@/lib/map-logic';
import { editPlaces, movePatch, reminderRenames, removePatch, renamePatch, restorePatch, savesHolding, type PlaceEdit } from '@/lib/place-edit-logic';
import { placeRemindersKey, placesKey } from '@/lib/places';
import { mergeKey, type SavedPlace } from '@/lib/places-logic';
import { queryClient } from '@/lib/query';
import { refetchReminders } from '@/lib/reminders';
import type { SaveDetail } from '@/lib/save-logic';
import { supabase } from '@/lib/supabase';

// Editing a saved place (M11): remove it from the map (with Undo), rename it, move its pin. Each
// is written to every row of the real place (the rows that share its merge_id), under the
// person's own row-level security. The maps change at once and go back if the server refuses.

/** The real place to edit, and the saves it is known to come from (their pages read their places again). */
export type PlaceTarget = { mergeId: string; itemIds: readonly string[] };

/** The place a pin or a list row stands for. */
export const placeTarget = (place: { id: string; merge_id?: string | null; item_ids?: readonly string[]; item_id?: string }, itemId?: string): PlaceTarget => ({
  mergeId: place.merge_id || place.id,
  itemIds: place.item_ids ?? (place.item_id ? [place.item_id] : itemId ? [itemId] : []),
});

const rowsOf = (userId: string, mergeId: string): SavedPlace[] => (queryClient.getQueryData<readonly SavedPlace[]>(placesKey(userId)) ?? []).filter((place) => mergeKey(place) === mergeId);

/** Every save page the app holds (`saveKey`), by save. */
const pages = () => queryClient.getQueriesData<SaveDetail | null>({ queryKey: ['save'] }).map(([key, detail]) => [String(key[1]), detail] as const);

/**
 * The target with every save the app knows the place came from. A save's own map knows only
 * itself, and the list of all places may never have been read, so the open pages are asked too.
 */
const whole = (userId: string, target: PlaceTarget): PlaceTarget => ({
  mergeId: target.mergeId,
  itemIds: [...new Set([...target.itemIds, ...rowsOf(userId, target.mergeId).map((row) => row.item_id), ...savesHolding(pages(), target.mergeId)])],
});

/** The lists the app holds: every saved place, and the places of each opened save. */
function show(userId: string, target: PlaceTarget, edit: PlaceEdit): () => void {
  const key = placesKey(userId);
  const before = queryClient.getQueryData<readonly SavedPlace[]>(key);
  if (before) queryClient.setQueryData<readonly SavedPlace[]>(key, editPlaces(before, target.mergeId, edit));
  const saves = target.itemIds.map((itemId) => [itemId, queryClient.getQueryData<SaveDetail | null>(saveKey(itemId))] as const);
  for (const [itemId, detail] of saves) {
    if (!detail || edit.kind === 'restore') continue;
    // A save's own places carry no save id; the same rule applies to them.
    queryClient.setQueryData<SaveDetail | null>(saveKey(itemId), { ...detail, places: [...editPlaces<MapPlace>(detail.places, target.mergeId, edit)] });
  }
  return () => {
    if (before) queryClient.setQueryData(key, before);
    for (const [itemId, detail] of saves) if (detail) queryClient.setQueryData(saveKey(itemId), detail);
  };
}

/** What the server now holds is read again: the maps, the saves' own pages, and which Areas offer a map. */
function reread(userId: string, target: PlaceTarget, library: boolean) {
  void queryClient.invalidateQueries({ queryKey: placesKey(userId) });
  const known = new Set(target.itemIds);
  // The place's saves, and any other page that shows places: one read before the place was
  // joined to this one does not know it holds it. A page that is not open reads again when it is.
  void queryClient.invalidateQueries({ queryKey: ['save'], predicate: (query) => known.has(String(query.queryKey[1])) || ((query.state.data as SaveDetail | null | undefined)?.places.length ?? 0) > 0 });
  if (library) void refetchLibrary(userId);
}

async function write(userId: string, given: PlaceTarget, edit: PlaceEdit, patch: Record<string, unknown> | null, first?: () => Promise<void>): Promise<boolean> {
  if (!patch) return false;
  const target = whole(userId, given);
  const back = show(userId, target, edit);
  await first?.();
  const sent = await supabase.from('places').update(patch).eq('merge_id', target.mergeId).is('removed_at', null);
  if (sent.error) {
    back();
    return false;
  }
  reread(userId, target, false);
  return true;
}

/**
 * "Rename": false when the name is empty or the server refused. The reminders "Remind me" made
 * for the place are found by its name ("Go to …"), so the open ones take the new name with it.
 */
export async function renamePlace(userId: string, target: PlaceTarget, name: string): Promise<boolean> {
  // The names the place goes by now, one for each save, read before they change.
  let before: { item_id: string; name: string }[] = [];
  const ok = await write(userId, target, { kind: 'rename', name }, renamePatch(name), async () => {
    const { data } = await supabase.from('places').select('item_id,name').eq('merge_id', target.mergeId).is('removed_at', null).limit(200);
    before = (data ?? []) as { item_id: string; name: string }[];
  });
  const change = ok ? reminderRenames(before, name) : null;
  if (!change) return ok;
  // One title at a time: a name may hold any character, and a list of them is not safe to send as one filter.
  const sent = await Promise.all(
    change.from.map((title) => supabase.from('reminders').update({ title: change.to }).in('source_item_id', change.itemIds).eq('created_via', 'manual').eq('status', 'open').eq('title', title).is('deleted_at', null)),
  );
  if (sent.some((result) => !result.error)) {
    for (const itemId of change.itemIds) {
      void queryClient.invalidateQueries({ queryKey: placeRemindersKey(itemId) });
      void queryClient.invalidateQueries({ queryKey: saveKey(itemId) });
    }
    void refetchReminders(userId);
  }
  return ok;
}

/** "Move pin": the place is where the person says it is. */
export const movePlace = (userId: string, target: PlaceTarget, at: { lat: number; lng: number }): Promise<boolean> => write(userId, target, { kind: 'move', ...at }, movePatch(at));

/**
 * "Remove from map": the place goes from every map and list at once. Its rows stay, marked as
 * removed, so writing a save again does not bring it back. `undo` puts back exactly what this removed.
 */
export async function removePlace(userId: string, given: PlaceTarget): Promise<{ ok: boolean; undo: () => Promise<boolean> }> {
  const rows = rowsOf(userId, given.mergeId);
  const target = whole(userId, given);
  const at = new Date().toISOString();
  const back = show(userId, target, { kind: 'remove' });
  const sent = await supabase.from('places').update(removePatch(at)).eq('merge_id', target.mergeId).is('removed_at', null);
  if (sent.error) {
    back();
    return { ok: false, undo: async () => false };
  }
  reread(userId, target, true);
  const undo = async () => {
    // Only the rows this removal took: a place removed earlier, or elsewhere, stays removed.
    const restored = await supabase.from('places').update(restorePatch()).eq('merge_id', target.mergeId).eq('removed_at', at);
    if (restored.error) return false;
    show(userId, target, { kind: 'restore', rows });
    reread(userId, target, true);
    return true;
  };
  return { ok: true, undo };
}
