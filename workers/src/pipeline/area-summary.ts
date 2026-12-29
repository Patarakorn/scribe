// What an Area holds (M13). After a save is ready and filed, each Area it is in has its summary
// written again from the summary so far and the save's title and summary line: one small call an
// Area. The capture function and `understand` then show it to the model beside the Area's name,
// so the next save is filed by what the Area is for and not by its name alone.
//
// A summary the person wrote ("What goes here") is never touched: such an Area is not even asked
// about, and the update names summary_edited = false, so words typed while the model was
// answering are not written over either. Like every stage, each statement names the owner.
// Nothing here can fail the save: the caller treats this stage as a bonus.
import { normalizeAreaSummary } from '@scribe/shared/area-summary';

import { type Job, logStage } from './stages';
import type { PipelineDeps } from './types';

/** A save is filed in at most two Areas by Scribe; the person may add more, and the first two are kept up. */
const MAX_AREAS = 2;

type AreaRow = { id: string; name: string; emoji: string; summary: string | null };

export async function areaSummaries(job: Job, deps: PipelineDeps): Promise<{ areas: number }> {
  const [item] = await deps.db.select<{ title: string | null; dek: string | null; status: string; hidden_in_areas: boolean | null }>(
    'items',
    { id: job.item_id, user_id: job.user_id, deleted_at: null },
    { columns: 'title,dek,status,hidden_in_areas', limit: 1 },
  );
  // A page of a guide is not in its Area as a save; the guide speaks for it.
  const title = item?.title?.trim();
  if (!item || !title || item.status !== 'ready' || item.hidden_in_areas === true) return { areas: 0 };

  const links = await deps.db.select<{ area_id: string }>('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id' });
  const ids = links.map((link) => link.area_id).slice(0, MAX_AREAS);
  if (ids.length === 0) return { areas: 0 };
  const areas = await deps.db.select<AreaRow>('areas', { id: ids, user_id: job.user_id, deleted_at: null, summary_edited: false }, { columns: 'id,name,emoji,summary' });

  let written = 0;
  for (const area of areas) {
    const started = Date.parse(deps.now());
    const answer = await deps.ai.summarizeArea({ area: { name: area.name, emoji: area.emoji }, summary: area.summary ?? null, save: { title, dek: item.dek?.trim() || null } });
    const summary = normalizeAreaSummary(answer.raw);
    if (summary && summary !== area.summary) written += await deps.db.update('areas', { id: area.id, user_id: job.user_id, summary_edited: false }, { summary });
    else if (summary) written += 1;
    await logStage(job, deps, 'area-summary', started, answer.usage);
  }
  return { areas: written };
}
