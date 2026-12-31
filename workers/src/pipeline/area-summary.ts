// What an Area holds (M13). After a save is ready and filed, each Area it is in has its summary
// written again from the summary so far and the save's title and summary line: one small call an
// Area. The capture function and `understand` then show it to the model beside the Area's name,
// so the next save is filed by what the Area is for and not by its name alone.
//
// A summary the person wrote ("What goes here") is never touched: such an Area is not even asked
// about, and the update names summary_edited = false, so words typed while the model was
// answering are not written over either. It also names the line the model was given, so the line
// of another save that finished at the same moment is not written over (see keepUp). Like every
// stage, each statement names the owner.
// Nothing here can fail the save: the caller treats this stage as a bonus.
import { normalizeAreaSummary } from '@scribe/shared/area-summary';

import { languageFor } from './language';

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

  const save = { title, dek: item.dek?.trim() || null };
  const language = await languageFor(deps, job.user_id);
  let written = 0;
  for (const area of areas) written += await keepUp(job, deps, area, save, language, true);
  return { areas: written };
}

/**
 * Writes one Area's line again, from the line as it was read. The update names that line, so a
 * line another save wrote while the model was answering is never written over: two saves that
 * finish in one Area at the same moment would otherwise lose one of the two. When that happens
 * the Area is read again and the model asked once more, from the newer line. A second miss gives
 * way: the other save's words stand, and the next save here catches up.
 */
async function keepUp(job: Job, deps: PipelineDeps, area: AreaRow, save: { title: string; dek: string | null }, language: string, again: boolean): Promise<number> {
  const started = Date.parse(deps.now());
  const answer = await deps.ai.summarizeArea({ area: { name: area.name, emoji: area.emoji }, summary: area.summary ?? null, save, language });
  await logStage(job, deps, 'area-summary', started, answer.usage);
  const summary = normalizeAreaSummary(answer.raw);
  if (!summary) return 0;
  const mine = { id: area.id, user_id: job.user_id, deleted_at: null, summary_edited: false };
  if (summary === area.summary) return 1;
  if ((await deps.db.update('areas', { ...mine, summary: area.summary ?? null }, { summary })) > 0) return 1;
  if (!again) return 0;
  // Not written: the person wrote their own (then no row comes back), or another save got there first.
  const [now] = await deps.db.select<AreaRow>('areas', mine, { columns: 'id,name,emoji,summary', limit: 1 });
  return now ? keepUp(job, deps, now, save, language, false) : 0;
}
