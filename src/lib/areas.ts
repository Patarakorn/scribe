import type { CoverResponse, RefileResponse } from '@scribe/shared/capture';
import { BUCKET_COVERS, COVER_LIMIT_MESSAGE, coverPath } from '@scribe/shared/covers';
import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { summaryPatch } from '@/lib/area-summary-logic';
import { callCapture } from '@/lib/capture-api';
import { readBytes } from '@/lib/files';
import { fitWithin } from '@/lib/image-logic';
import { changeLibrary, libraryKey, readLibrary, refetchLibrary } from '@/lib/library';
import { AREA_COLUMNS, putArea, removeArea, type AreaRow } from '@/lib/library-logic';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

// What the long-press menu on an Area does (PRD 6.3). Each change shows at once and goes back if it is refused.

type Patch = Partial<Pick<AreaRow, 'name' | 'emoji' | 'cover_path' | 'cover_status' | 'cover_focus' | 'summary' | 'summary_edited'>>;

/** Changes some fields of an Area as it is held on the phone, on top of whatever else has changed since. */
function patchHeld(userId: string, area: AreaRow, patch: Patch) {
  changeLibrary(userId, (library) => putArea(library, { ...(library.areas.find((row) => row.id === area.id) ?? area), ...patch }));
}

async function patchArea(userId: string, area: AreaRow, patch: Patch): Promise<{ ok: boolean; code?: string }> {
  patchHeld(userId, area, patch);
  const { error } = await supabase.from('areas').update(patch).eq('id', area.id);
  if (!error) return { ok: true };
  const back = Object.fromEntries(Object.keys(patch).map((key) => [key, area[key as keyof Patch]])) as Patch;
  patchHeld(userId, area, back);
  return { ok: false, code: error.code };
}

/** A person cannot have two Areas with one name: `exists` says the name is taken. */
export async function renameArea(userId: string, area: AreaRow, name: string): Promise<'ok' | 'exists' | 'failed'> {
  const clean = name.replace(/\s+/g, ' ').trim();
  if (!clean || clean === area.name) return 'ok';
  const result = await patchArea(userId, area, { name: clean });
  return result.ok ? 'ok' : result.code === '23505' ? 'exists' : 'failed';
}

/**
 * "What goes here" (M13): the line Scribe keeps about an Area and reads when it files a save.
 * What the person writes is theirs from then on; an emptied field hands it back to Scribe.
 */
export async function setAreaSummary(userId: string, area: AreaRow, typed: string): Promise<boolean> {
  const patch = summaryPatch(typed, area);
  return patch ? (await patchArea(userId, area, patch)).ok : true;
}

export async function setAreaEmoji(userId: string, area: AreaRow, emoji: string): Promise<boolean> {
  return emoji === area.emoji ? true : (await patchArea(userId, area, { emoji })).ok;
}

/** "Or choose one": one of the pictures painted by the last Regenerate. */
export async function chooseCover(userId: string, area: AreaRow, path: string): Promise<boolean> {
  return path === area.cover_path ? true : (await patchArea(userId, area, { cover_path: path, cover_status: 'ready' })).ok;
}

const COVER_EDGE = 1536;

/** "Upload your own": the picked picture becomes the cover, converted on the phone like any capture. */
export async function uploadCover(userId: string, area: AreaRow, sourceUri: string): Promise<boolean> {
  try {
    const full = await ImageManipulator.manipulate(sourceUri).renderAsync();
    const size = fitWithin(full.width, full.height, COVER_EDGE);
    const image = size ? await ImageManipulator.manipulate(full).resize(size).renderAsync() : full;
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    const path = coverPath(userId, area.id, Crypto.randomUUID());
    const sent = await supabase.storage.from(BUCKET_COVERS).upload(path, await readBytes(saved.uri), { contentType: 'image/jpeg', upsert: true });
    if (sent.error) return false;
    return (await patchArea(userId, area, { cover_path: path, cover_status: 'ready', cover_focus: null })).ok;
  } catch {
    return false;
  }
}

/**
 * "Regenerate cover": four new pictures are painted; the first becomes the cover. The card shimmers
 * until they arrive over the live feed. `message` is what to tell the person when it could not start.
 */
export async function regenerateCover(userId: string, area: AreaRow): Promise<{ ok: boolean; message?: string }> {
  patchHeld(userId, area, { cover_status: 'painting' });
  const sent = await callCapture<CoverResponse>({ action: 'cover', area_id: area.id });
  if (sent.ok) return { ok: true };
  patchHeld(userId, area, { cover_status: area.cover_status });
  if (sent.status === 409) {
    // Already being painted (asked twice): the first request stands.
    void refetchLibrary(userId);
    return { ok: true };
  }
  return { ok: false, message: sent.status === 429 ? COVER_LIMIT_MESSAGE : 'Couldn’t paint a new cover. Try again.' };
}

/**
 * "Delete Area": the Area leaves the grid at once, and its saves that are left without one are
 * filed elsewhere by Scribe. `done` says whether the server took the delete (when it did not, the
 * Area is back on the grid). `undo` brings the Area back with its saves and takes Scribe's moves
 * away again; it waits for the delete to finish first, so it is safe to tap straight away.
 */
export function deleteAreaAndRefile(userId: string, area: AreaRow): { count: number; done: Promise<boolean>; undo: () => Promise<boolean> } {
  const before = readLibrary(userId);
  const live = new Set(before.items.map((item) => item.id));
  const itemIds = before.links.filter((link) => link.area_id === area.id && live.has(link.item_id)).map((link) => link.item_id);
  changeLibrary(userId, (library) => removeArea(library, area.id));

  type Filed = { item_id: string; assigned_by: string };
  const work = (async (): Promise<{ filed: Filed[]; moved: RefileResponse | null } | null> => {
    // Who filed each save here is kept, so Undo puts the rows back exactly.
    const filed = await supabase.from('item_areas').select('item_id,assigned_by').eq('area_id', area.id);
    const gone = filed.error ? filed : await supabase.from('areas').update({ deleted_at: new Date().toISOString() }).eq('id', area.id);
    if (gone.error) {
      queryClient.setQueryData(libraryKey(userId), before);
      return null;
    }
    await supabase.from('item_areas').delete().eq('area_id', area.id);
    let moved: RefileResponse | null = null;
    if (itemIds.length > 0) {
      const sent = await callCapture<RefileResponse>({ action: 'refile', area_id: area.id, item_ids: itemIds.slice(0, 200) });
      if (sent.ok) moved = sent.data;
      void refetchLibrary(userId);
    }
    return { filed: (filed.data ?? []) as Filed[], moved };
  })();

  const undo = async () => {
    const outcome = await work;
    if (!outcome) return false;
    const back = await supabase.from('areas').update({ deleted_at: null }).eq('id', area.id).select(AREA_COLUMNS).maybeSingle();
    if (back.error || !back.data) return false;
    const rows = outcome.filed.map((row) => ({ item_id: row.item_id, area_id: area.id, assigned_by: row.assigned_by }));
    if (rows.length > 0) await supabase.from('item_areas').upsert(rows, { onConflict: 'item_id,area_id' });
    const { moved } = outcome;
    if (moved) {
      await Promise.all(moved.moves.map((move) => supabase.from('item_areas').delete().eq('item_id', move.item_id).eq('area_id', move.area_id)));
      if (moved.created) await supabase.from('areas').update({ deleted_at: new Date().toISOString() }).eq('id', moved.created.id);
    }
    await refetchLibrary(userId);
    return true;
  };

  return { count: itemIds.length, done: work.then((outcome) => outcome !== null), undo };
}
