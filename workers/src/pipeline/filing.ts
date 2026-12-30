// Where a save goes when nothing has filed it. Kept apart from the stages so that the sweeper,
// which shows a stranded save again, can file it without loading everything that reads one.
import { findSimilarArea } from '@scribe/shared/areas';
import { normalizeNewArea, type AreaRef, type ProposedArea } from '@scribe/shared/triage';

import type { PipelineDeps } from './types';

type Ids = { item_id: string; user_id: string };
type DbOnly = Pick<PipelineDeps, 'db'>;
type AreaRow = AreaRef & { created_by?: string; sort?: number };
/** What filing needs to know of a save. */
type Filed = { triage: { areas?: { area_id?: string }[]; new_area?: unknown } | null };
const FALLBACK_AREA: ProposedArea = { name: 'Unsorted', emoji: '📁' };

/**
 * A page that is a save of its own again (its guide was given up, or it was left out of it): if
 * it was never filed, it is filed now. `prefer` is where the guide was. A page still being read
 * is left to its own `settle`, which no longer finds it hidden; one that failed is not filed.
 */
export async function fileShown(job: Ids, deps: DbOnly, prefer: readonly string[] = []): Promise<void> {
  const [item] = await deps.db.select<Filed & { status: string; hidden_in_areas: boolean | null }>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: 'status,hidden_in_areas,triage', limit: 1 });
  if (!item || item.status !== 'ready' || item.hidden_in_areas === true) return;
  const links = await deps.db.select('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id', limit: 1 });
  if (links.length > 0) return;
  await fileUnplaced(job, deps, item, { area_ids: prefer, new_area: null });
}

/**
 * A page given back while it is deleted, because the save it was a page of was deleted with it.
 * Undo can bring both back for an hour, and then this one is a save of its own: so that it is
 * somewhere, it is put where that save is, or else where triage had guessed. No Area is made for
 * something that may never come back.
 */
export async function fileGone(job: Ids, deps: DbOnly, prefer: readonly string[]): Promise<void> {
  const [item] = await deps.db.select<Filed & { status: string; deleted_at: string | null }>('items', { id: job.item_id, user_id: job.user_id }, { columns: 'status,deleted_at,triage', limit: 1 });
  if (!item || item.deleted_at === null || item.status !== 'ready') return;
  const links = await deps.db.select('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id', limit: 1 });
  if (links.length > 0) return;
  const live = await deps.db.select<{ id: string }>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id' });
  const guess = item.triage?.areas?.[0]?.area_id;
  const wanted = prefer.length > 0 ? prefer : guess ? [guess] : [];
  const targets = wanted.filter((id) => live.some((area) => area.id === id));
  if (targets.length === 0) return;
  await deps.db.insert('item_areas', targets.map((area_id) => ({ item_id: job.item_id, area_id, user_id: job.user_id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
}

export async function fileUnplaced(job: Ids, deps: DbOnly, item: Filed, understood: { area_ids: readonly string[]; new_area: ProposedArea | null }): Promise<void> {
  const liveAreas = () => deps.db.select<AreaRow>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji,sort' });
  let live = await liveAreas();
  let targets: string[] = understood.area_ids.filter((id) => live.some((area) => area.id === id));

  if (targets.length === 0) {
    const guess = item.triage?.areas?.[0]?.area_id;
    const proposal = understood.new_area ?? normalizeNewArea(item.triage?.new_area, live) ?? (guess && live.some((area) => area.id === guess) ? null : FALLBACK_AREA);
    if (!proposal) {
      targets = [guess!];
    } else {
      // Never an Area whose name repeats or nearly repeats one the person already has.
      let home = findSimilarArea(proposal.name, live);
      if (!home) {
        const id = crypto.randomUUID();
        try {
          // After the Areas the person already has, not among them.
          const sort = live.reduce((max, area) => Math.max(max, Number(area.sort) || 0), 0) + 1;
          await deps.db.insert('areas', { id, user_id: job.user_id, name: proposal.name, emoji: proposal.emoji, created_by: 'ai', cover_style: 'painting', sort });
          home = { id, ...proposal };
        } catch (error) {
          // The app created the same Area a moment ago (the unique index refused ours): use theirs.
          if (!/failed with 409$/.test((error as Error).message)) throw error;
          live = await liveAreas();
          home = findSimilarArea(proposal.name, live);
          if (!home) throw error;
        }
      }
      targets = [home.id];
    }
  }
  await deps.db.insert('item_areas', targets.map((area_id) => ({ item_id: job.item_id, area_id, user_id: job.user_id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
}
