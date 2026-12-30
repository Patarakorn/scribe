import type { MovedResponse, RewriteResponse } from '@scribe/shared/capture';
import type { ProposedArea } from '@scribe/shared/triage';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';

import { callCapture } from '@/lib/capture-api';
import { contextOutcome, type ContextOutcome } from '@/lib/edit-logic';
import {
  AREA_COLUMNS,
  EMPTY_LIBRARY,
  ITEM_COLUMNS,
  applyChange,
  areasWaitingForCover,
  itemAreaIds,
  putArea,
  putItem,
  removeArea,
  removeItems,
  setItemAreas,
  type AreaRow,
  type Change,
  type GoalLinkRow,
  type ItemRow,
  type Library,
  type LinkRow,
  type RelationRow,
} from '@/lib/library-logic';
import { movedRequest } from '@/lib/moved-logic';
import { queryClient } from '@/lib/query';
import { inheritAreas } from '@/lib/reminder-areas';
import type { AreaCorrection } from '@/lib/review-logic';
import { supabase } from '@/lib/supabase';

// The person's Areas and saves: one cached value, read once, then kept current by live changes
// from the server and by the app's own changes, which show at once and go back if they fail.

const ITEM_LIMIT = 500;

export const libraryKey = (userId: string | undefined) => ['library', userId] as const;

async function fetchLibrary(): Promise<Library> {
  const [areas, items, links, places, relations, goalLinks] = await Promise.all([
    supabase.from('areas').select(AREA_COLUMNS).is('deleted_at', null).order('sort').order('created_at'),
    supabase.from('items').select(ITEM_COLUMNS).is('deleted_at', null).order('captured_at', { ascending: false }).limit(ITEM_LIMIT),
    supabase.from('item_areas').select('item_id,area_id'),
    supabase.from('places').select('item_id').is('removed_at', null),
    supabase.from('item_relations').select('id,parent_item_id,child_item_id,kind,status,reason,in_guide'),
    supabase.from('item_goals').select('item_id,goal_id'),
  ]);
  if (areas.error) throw areas.error;
  if (items.error) throw items.error;
  if (links.error) throw links.error;
  const live = new Set((areas.data as AreaRow[]).map((area) => area.id));
  return {
    areas: areas.data as AreaRow[],
    items: items.data as ItemRow[],
    links: (links.data as LinkRow[]).filter((link) => live.has(link.area_id)),
    // Which saves hold places decides whether an Area offers its Map; not having the answer only hides that.
    placeItemIds: places.error ? [] : [...new Set((places.data as { item_id: string }[]).map((place) => place.item_id))],
    // Proposals and goal tags are extras: without them the library still opens, with no cards and empty goals.
    relations: relations.error ? [] : (relations.data as RelationRow[]),
    goalLinks: goalLinks.error ? [] : (goalLinks.data as GoalLinkRow[]),
  };
}

export function useLibrary(userId: string | undefined) {
  return useQuery({ queryKey: libraryKey(userId), enabled: Boolean(userId), queryFn: fetchLibrary });
}

export function readLibrary(userId: string): Library {
  return queryClient.getQueryData<Library>(libraryKey(userId)) ?? EMPTY_LIBRARY;
}

/** Changes the cached library. Returns the value from before, for putting back. */
export function changeLibrary(userId: string, change: (library: Library) => Library): Library {
  const before = readLibrary(userId);
  queryClient.setQueryData<Library>(libraryKey(userId), change(before));
  return before;
}

export const refetchLibrary = (userId: string) => queryClient.invalidateQueries({ queryKey: libraryKey(userId) });
const refetch = refetchLibrary;

/** One save, opened: its article, actionables and reminders (see save.ts). */
export const saveKey = (itemId: string | undefined) => ['save', itemId] as const;

/** Live changes to saves, Areas, filing, proposals and goal tags (PRD 3.4). Rows of other people never arrive: RLS applies to the feed too. */
export function useLibraryRealtime(userId: string | undefined) {
  useEffect(() => {
    if (!userId) return;
    const apply = (table: string) => (payload: { eventType: string; new: unknown; old: unknown }) => {
      const change = { table, eventType: payload.eventType, new: payload.new ?? {}, old: payload.old ?? {} } as Change;
      // Before the first read has answered there is nothing to patch; that read will include the change.
      if (queryClient.getQueryData(libraryKey(userId))) changeLibrary(userId, (library) => applyChange(library, change));
      // An open save reads its own row again: a rewrite or a finished read changes more than the list shows.
      const changed = table === 'items' ? (change.new.id ?? change.old.id) : null;
      if (typeof changed === 'string') void queryClient.invalidateQueries({ queryKey: saveKey(changed) });
    };
    const filter = `user_id=eq.${userId}`;
    const channel = supabase
      .channel(`library:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter }, apply('items'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'areas', filter }, apply('areas'))
      // Removals carry only the row's key, so they cannot be filtered by owner; RLS still decides who hears them.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_areas' }, apply('item_areas'))
      // Proposals (combine, link) and goal tags arrive when the pipeline has looked at a save.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_relations' }, apply('item_relations'))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'item_goals' }, apply('item_goals'))
      .subscribe((status) => {
        // Anything that changed while the feed was down is picked up by reading again.
        if (status === 'SUBSCRIBED') void refetch(userId);
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);
}

// ---------------------------------------------------------------- changes

/** Files a save under exactly these Areas. */
export async function fileItem(userId: string, itemId: string, areaIds: readonly string[], assignedBy: 'ai' | 'user'): Promise<boolean> {
  const before = changeLibrary(userId, (library) => setItemAreas(library, itemId, areaIds));
  const kept = areaIds.length > 0 ? `(${areaIds.join(',')})` : null;
  const removal = supabase.from('item_areas').delete().eq('item_id', itemId);
  const [removed, added] = await Promise.all([
    kept ? removal.not('area_id', 'in', kept) : removal,
    areaIds.length > 0
      ? supabase.from('item_areas').upsert(
          areaIds.map((area_id) => ({ item_id: itemId, area_id, assigned_by: assignedBy })),
          { onConflict: 'item_id,area_id' },
        )
      : Promise.resolve({ error: null }),
  ]);
  if (removed.error || added.error) {
    changeLibrary(userId, (library) => setItemAreas(library, itemId, itemAreaIds(before, itemId)));
    return false;
  }
  for (const areaId of areasWaitingForCover(before, itemId, areaIds)) void paintFirstCover(userId, areaId);
  // The person moved it: a reminder added from this save follows, and a suggestion is made again (M13).
  const moved = movedRequest(itemId, itemAreaIds(before, itemId), areaIds, assignedBy);
  if (moved) {
    void callCapture<MovedResponse>(moved).then((sent) => {
      if (sent.ok) movedListeners.forEach((listener) => listener(sent.data));
    });
  }
  return true;
}

const movedListeners = new Set<(moved: MovedResponse) => void>();

/** Hears what the server did after a save was moved: the review card shows a suggestion made again. Returns how to stop. */
export function onMoved(listener: (moved: MovedResponse) => void): () => void {
  movedListeners.add(listener);
  return () => void movedListeners.delete(listener);
}

/** An Area's first save was filed by hand: its cover is painted now (PRD 6.4). Quiet if it cannot be. */
async function paintFirstCover(userId: string, areaId: string): Promise<void> {
  const status = (cover_status: AreaRow['cover_status']) =>
    changeLibrary(userId, (library) => {
      const area = library.areas.find((row) => row.id === areaId);
      return area ? putArea(library, { ...area, cover_status }) : library;
    });
  const before = status('painting').areas.find((row) => row.id === areaId)?.cover_status ?? 'none';
  const sent = await callCapture({ action: 'cover', area_id: areaId });
  if (!sent.ok) status(before);
}

export type NewArea = { name: string; emoji: string; coverStyle?: 'painting' | 'print' | 'sketch'; createdBy: 'ai' | 'user' };

/**
 * Makes an Area. A person cannot have two live Areas with the same name, so when one exists
 * already that one is returned, with `existed` set.
 */
export async function createArea(userId: string, input: NewArea): Promise<{ area: AreaRow; existed: boolean } | null> {
  const name = input.name.trim();
  const library = readLibrary(userId);
  const sort = library.areas.reduce((max, area) => Math.max(max, area.sort), 0) + 1;
  const { data, error } = await supabase
    .from('areas')
    .insert({ name, emoji: input.emoji, cover_style: input.coverStyle ?? 'painting', created_by: input.createdBy, sort })
    .select(AREA_COLUMNS)
    .single();
  if (!error) {
    changeLibrary(userId, (current) => putArea(current, data as AreaRow));
    return { area: data as AreaRow, existed: false };
  }
  if (error.code !== '23505') return null;
  const found = await supabase.from('areas').select(AREA_COLUMNS).is('deleted_at', null).ilike('name', name.replace(/[%_\\]/g, '\\$&')).limit(1).maybeSingle();
  if (found.error || !found.data) return null;
  changeLibrary(userId, (current) => putArea(current, found.data as AreaRow));
  return { area: found.data as AreaRow, existed: true };
}

/** Takes an Area away (Undo). Its saves must have been filed elsewhere first. */
export async function deleteArea(userId: string, areaId: string): Promise<boolean> {
  const before = changeLibrary(userId, (library) => removeArea(library, areaId));
  const { error } = await supabase.from('areas').update({ deleted_at: new Date().toISOString() }).eq('id', areaId);
  if (error) {
    queryClient.setQueryData(libraryKey(userId), before);
    return false;
  }
  await supabase.from('item_areas').delete().eq('area_id', areaId);
  return true;
}

/** Undo for a capture: the saves, and any reminder Scribe suggested for them, are removed. */
export async function removeSaves(userId: string, itemIds: readonly string[]): Promise<boolean> {
  if (itemIds.length === 0) return true;
  const before = changeLibrary(userId, (library) => removeItems(library, itemIds));
  const now = new Date().toISOString();
  const [items] = await Promise.all([
    supabase.from('items').update({ deleted_at: now }).in('id', itemIds),
    supabase.from('reminders').update({ deleted_at: now }).in('source_item_id', itemIds).eq('status', 'suggested'),
  ]);
  if (items.error) {
    queryClient.setQueryData(libraryKey(userId), before);
    return false;
  }
  return true;
}

/** Add on the review card: the suggestion becomes a real reminder. */
export async function acceptReminder(reminderId: string): Promise<boolean> {
  return (await acceptSuggestion(reminderId)) === 'added';
}

/**
 * Adds a suggested reminder, and says which way it went. A suggestion can be made again or dropped
 * while its card is up (M13): `gone` is one that is no longer there to add.
 */
export async function acceptSuggestion(reminderId: string): Promise<'added' | 'gone' | 'failed'> {
  const { data, error } = await supabase.from('reminders').update({ status: 'open' }).eq('id', reminderId).select('id');
  if (error) return 'failed';
  if ((data?.length ?? 0) === 0) return 'gone';
  void inheritAreas(reminderId);
  return 'added';
}

/**
 * Saves what the person wrote about a save, and says what became of it. This is the one way a
 * note reaches the server after the save exists: the review card, "Your context" on the article
 * and the "…" sheet all end here. It goes through the server (M13): a save that has been read is
 * written again with the note in hand, and may move Area; one still being read keeps the note for
 * the pipeline to find; one already being written again takes nothing (`busy`).
 */
export async function saveContext(itemId: string, note: string): Promise<ContextOutcome> {
  return contextOutcome(await callCapture<RewriteResponse>({ action: 'rewrite', id: itemId, note }));
}

/** Remembers that the person moved a save, so Scribe files the next one like it better (PRD 7.2). */
export async function recordCorrection(itemId: string, correction: AreaCorrection): Promise<void> {
  await supabase.from('corrections').insert({ item_id: itemId, kind: 'area', before: correction.before, after: correction.after });
}

/** Retry on a failed row: it goes back to Reading… at once. */
export async function retrySave(userId: string, item: ItemRow): Promise<boolean> {
  changeLibrary(userId, (library) => putItem(library, { ...item, status: 'queued', error: null }));
  const result = await callCapture<{ id: string }>({ action: 'retry', id: item.id });
  if (result.ok) return true;
  // Already being read again (asked twice) is not a failure.
  if (result.status === 409) {
    void refetch(userId);
    return true;
  }
  changeLibrary(userId, (library) => putItem(library, item));
  return false;
}

/** A capture Scribe has accepted, as the row it will be. The server's own row replaces it when it arrives. */
export function itemFromCapture(entry: { id: string; type: ItemRow['type']; capturedAt: string; text?: string; url?: string; file?: { name: string }; batchId?: string; title?: string; context?: string; joins?: string }): ItemRow {
  const url = entry.url ? entry.url : entry.type === 'chat' && entry.text && /^https?:\/\/\S+$/i.test(entry.text.trim()) ? entry.text.trim() : null;
  return {
    id: entry.id,
    type: entry.type,
    status: 'queued',
    error: null,
    title: entry.title ?? null,
    dek: null,
    view: null,
    thumb_path: null,
    original_path: null,
    original_mime: null,
    original_name: entry.file?.name ?? null,
    source_url: url,
    import_batch_id: entry.batchId ?? null,
    // A photo saved together with others shows as the one save they become, not by itself (M13).
    // Something added to a save shows as part of that save (M14).
    hidden_in_areas: Boolean(entry.context) || Boolean(entry.joins),
    rewriting: false,
    duration_seconds: null,
    captured_at: entry.capturedAt,
  };
}

export type { ProposedArea };
