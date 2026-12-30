// Cover art for Areas (PRD 6.4, 10.5).
//
//   firstCovers      the last stage of reading a save: an Area the save is in that has no cover
//                    gets one picture. Never repainted unless the person asks.
//   regenerateCover  the `cover` job, queued by Regenerate cover: four new pictures; the first
//                    becomes the cover and all four are kept to choose from.
//
// Painting is claimed on the Area row (cover_status = 'painting', cover_job_id = this job), in
// one statement, so two jobs cannot paint the same Area and a redelivered job picks up only its
// own claim. Generations are counted per person per day and stop at the limit. Like every
// stage, each read and write of a person's data names the owner.
import { BUCKET_COVERS, COVER_ALTERNATES, COVER_DAILY_LIMIT, coverPath, coverPrompt, type CoverStyle, isCoverStyle, normalizeCoverPick } from '@scribe/shared/covers';
import { localDate } from '@scribe/shared/dates';

import { type Job, loadItem } from './stages';
import type { PipelineDeps, Usage } from './types';

export type CoverJob = { job_id: string; area_id: string; user_id: string };

type Area = {
  id: string;
  name: string;
  emoji: string;
  created_by: string;
  cover_style: string;
  cover_path: string | null;
  cover_status: string;
  cover_job_id: string | null;
};
const AREA_COLUMNS = 'id,name,emoji,created_by,cover_style,cover_path,cover_status,cover_job_id';

async function titlesIn(area: Area, userId: string, deps: PipelineDeps): Promise<string[]> {
  const links = await deps.db.select<{ item_id: string }>('item_areas', { area_id: area.id, user_id: userId }, { columns: 'item_id', limit: 12 });
  if (links.length === 0) return [];
  const items = await deps.db.select<{ title: string | null }>('items', { id: links.map((link) => link.item_id), user_id: userId, deleted_at: null }, { columns: 'title', limit: 12 });
  return items.map((item) => item.title?.trim() ?? '').filter(Boolean).slice(0, 8);
}

/** Chooses a subject, paints `count` pictures and stores them under the owner's folder. Returns their paths. */
async function paintInto(area: Area, userId: string, count: number, deps: PipelineDeps): Promise<{ paths: string[]; style: CoverStyle; focus: string; usage: Usage }> {
  // The person's choice of style stands. For an Area Scribe created, the model picks.
  const fixed = area.created_by === 'user' ? (isCoverStyle(area.cover_style) ? area.cover_style : 'painting') : null;
  const titles = await titlesIn(area, userId, deps);
  const picked = await deps.ai.pickCover({ name: area.name, emoji: area.emoji, titles });
  const pick = normalizeCoverPick(picked.raw, fixed) ?? { subject: `A calm still life that stands for "${area.name}"`, style: fixed ?? 'painting', focus: 'center' };
  const painted = await deps.ai.paint({ prompt: coverPrompt(pick.style, pick.subject), count });
  const paths: string[] = [];
  for (const image of painted.images.slice(0, count)) {
    const path = coverPath(userId, area.id, crypto.randomUUID());
    await deps.db.upload(BUCKET_COVERS, path, image, 'image/jpeg');
    paths.push(path);
  }
  if (paths.length === 0) throw new Error('no cover was painted');
  return { paths, style: pick.style, focus: pick.focus, usage: painted.usage };
}

async function today(userId: string, deps: PipelineDeps): Promise<string> {
  const profiles = await deps.db.select<{ timezone: string | null }>('profiles', { id: userId }, { columns: 'timezone', limit: 1 });
  return localDate(new Date(deps.now()), profiles[0]?.timezone ?? 'UTC');
}

// ------------------------------------------------------------------ the first cover

export async function firstCovers(job: Job, deps: PipelineDeps): Promise<{ painted: number }> {
  const item = await loadItem(job, deps);
  // A page of a guide is not in its Area as a save (M13): the guide gets the Area its cover.
  if (!item || item.hidden_in_areas === true) return { painted: 0 };
  const links = await deps.db.select<{ area_id: string }>('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id' });
  if (links.length === 0) return { painted: 0 };
  const areas = await deps.db.select<Area>('areas', { id: links.map((link) => link.area_id), user_id: job.user_id, deleted_at: null, cover_path: null }, { columns: AREA_COLUMNS });

  let painted = 0;
  for (const area of areas) {
    const mine = { id: area.id, user_id: job.user_id };
    // Free to take (never painted, or the last try failed), or already held by this very job (a retried step).
    const resumed = area.cover_status === 'painting' && area.cover_job_id === job.job_id;
    if (!resumed) {
      if (area.cover_status !== 'none' && area.cover_status !== 'failed') continue;
      const claimed = await deps.db.update('areas', { ...mine, cover_path: null, cover_status: area.cover_status }, { cover_status: 'painting', cover_job_id: job.job_id, cover_claimed_at: deps.now() });
      if (claimed !== 1) continue;
    }
    const started = Date.parse(deps.now());
    const log = (status: 'done' | 'failed', usage: Usage | null, error: string | null) =>
      deps.db.insert('job_log', {
        user_id: job.user_id,
        item_id: job.item_id,
        area_id: area.id,
        stage: 'cover',
        status,
        model: usage?.model ?? null,
        duration_ms: Math.max(0, Date.parse(deps.now()) - started),
        error,
        finished_at: deps.now(),
      });
    try {
      if (!resumed) {
        const allowed = await deps.db.rpc<boolean>('claim_cover_generation', { p_user_id: job.user_id, p_day: await today(job.user_id, deps), p_limit: COVER_DAILY_LIMIT });
        if (!allowed) {
          // Over today's limit: the Area keeps its plain cover and gets one with a later save.
          await deps.db.update('areas', { ...mine, cover_job_id: job.job_id }, { cover_status: 'none', cover_job_id: null });
          continue;
        }
      }
      const result = await paintInto(area, job.user_id, 1, deps);
      await deps.db.update('areas', { ...mine, cover_job_id: job.job_id }, { cover_path: result.paths[0], cover_style: result.style, cover_focus: result.focus, cover_status: 'ready', cover_job_id: null });
      await log('done', result.usage, null);
      painted += 1;
    } catch (error) {
      // Never the save's problem. The Area shows its plain cover and Regenerate still works.
      await deps.db.update('areas', { ...mine, cover_job_id: job.job_id }, { cover_status: 'failed', cover_job_id: null });
      await log('failed', null, (error instanceof Error ? error.message : 'unknown error').slice(0, 500));
    }
  }
  return { painted };
}

// ------------------------------------------------------------------ Regenerate cover

export async function regenerateCover(job: CoverJob, deps: PipelineDeps): Promise<{ status: 'ready' | 'failed' | 'skipped' }> {
  const mine = { id: job.area_id, user_id: job.user_id };
  const [area] = await deps.db.select<Area>('areas', { ...mine, deleted_at: null }, { columns: AREA_COLUMNS, limit: 1 });
  // `capture` made the claim and counted the generation. Without the claim there is nothing to do:
  // the job was already finished, or a newer request took over.
  if (!area || area.cover_status !== 'painting' || area.cover_job_id !== job.job_id) return { status: 'skipped' };
  const started = Date.parse(deps.now());
  await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
  const holding = { ...mine, cover_job_id: job.job_id };
  try {
    // An Area that never had a cover gets one picture, like the one that comes with a first save.
    const first = !area.cover_path;
    const result = await paintInto(area, job.user_id, first ? 1 : COVER_ALTERNATES, deps);
    await deps.db.update('areas', holding, {
      cover_path: result.paths[0],
      ...(first ? {} : { cover_alternates: result.paths }),
      cover_style: result.style,
      cover_focus: result.focus,
      cover_status: 'ready',
      cover_job_id: null,
    });
    await deps.db.update('job_log', { id: job.job_id }, { status: 'done', model: result.usage.model, duration_ms: Math.max(0, Date.parse(deps.now()) - started), finished_at: deps.now() });
    return { status: 'ready' };
  } catch (error) {
    // The cover that was there stays.
    await deps.db.update('areas', holding, { cover_status: area.cover_path ? 'ready' : 'failed', cover_job_id: null });
    await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: (error instanceof Error ? error.message : 'unknown error').slice(0, 500), finished_at: deps.now() });
    return { status: 'failed' };
  }
}
