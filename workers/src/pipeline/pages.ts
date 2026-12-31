// The pages of a save (M14): what `item_relations` lists under it (kind 'combined', accepted,
// `in_guide`), and what happens to one that is read late.
//
// A thing can be added to a save before it has been read: the recorder attaches while it runs,
// and a long recording or a large PDF takes minutes. The save it joins waits a while and is then
// written without it. The thing stays listed and out of the Areas, and is taken in as soon as it
// can be: by the job that was writing the save, if that is still running when the thing is read
// (`claimLate` at the job's end), or else by the thing's own read when that ends (`pageLate`).
// One statement marks the save `rewriting`, so the two never both write it.
import { TranscriptData } from '@scribe/shared/understand';

import type { Runner } from './run';
import type { PipelineDeps } from './types';

type Ids = { item_id: string; user_id: string };
type DbOnly = Pick<PipelineDeps, 'db'>;

/** How many times one job writes a save again for pages that were read while it ran. */
export const LATE_PASSES = 20;

/**
 * Of these saves, the ones the pipeline is reading now. A file's row is written before the file
 * is sent and is `queued` from then on, so a queued save counts only when a read of it is queued
 * or running: one whose file never arrived is not waited for past the first wait.
 */
export async function beingRead(userId: string, deps: DbOnly, sources: readonly { id: string; status: string }[]): Promise<Set<string>> {
  const reading = new Set(sources.filter((source) => ['extracting', 'understanding', 'embedding'].includes(source.status)).map((source) => source.id));
  const queued = sources.filter((source) => source.status === 'queued').map((source) => source.id);
  if (queued.length > 0) {
    const jobs = await deps.db.select<{ item_id: string }>('job_log', { user_id: userId, item_id: queued, stage: 'ingest', status: ['queued', 'running'] }, { columns: 'item_id' });
    for (const job of jobs) reading.add(job.item_id);
  }
  return reading;
}

/** The saves listed as pages of this one, whether or not they still exist. */
export async function listedPages(parent: Ids, deps: DbOnly): Promise<string[]> {
  const rows = await deps.db.select<{ child_item_id: string }>('item_relations', { user_id: parent.user_id, parent_item_id: parent.item_id, kind: 'combined', status: 'accepted', in_guide: true }, { columns: 'child_item_id' });
  return rows.map((row) => row.child_item_id);
}

/**
 * The pages a save shows: a recording's attachments in its view, a guide's pages in its article.
 * Null when that cannot be told (a guide written before pages carried the save they are).
 */
export function shownPages(row: { type: string; article: unknown; view_data: unknown }): Set<string> | null {
  if (row.type === 'recording') {
    const data = TranscriptData.safeParse(row.view_data);
    return new Set(data.success ? (data.data.attached ?? []).map((entry) => entry.item_id) : []);
  }
  const pages = (row.article as { pages?: { item_id?: string | null }[] } | null)?.pages ?? [];
  if (pages.length === 0 || !pages.every((page) => page.item_id)) return null;
  return new Set(pages.map((page) => page.item_id!));
}

/**
 * True when something this save lists has been read and is not in it yet, and the save is now
 * marked to be written once more. False when the save is not there, is not ready, or is being
 * written by someone else: whoever writes it looks again when they are done.
 */
export async function claimLate(parent: Ids, deps: DbOnly): Promise<boolean> {
  const own = { id: parent.item_id, user_id: parent.user_id, deleted_at: null };
  const [row] = await deps.db.select<{ type: string; status: string; rewriting: boolean | null; article: unknown; view_data: unknown }>('items', own, { columns: 'type,status,rewriting,article,view_data', limit: 1 });
  if (!row || row.status !== 'ready' || row.rewriting === true) return false;
  const listed = await listedPages(parent, deps);
  if (listed.length === 0) return false;
  const known = shownPages(row);
  const read = await deps.db.select<{ id: string; hidden_in_areas: boolean | null }>('items', { id: listed, user_id: parent.user_id, status: 'ready', deleted_at: null }, { columns: 'id,hidden_in_areas' });
  const late = read.filter((page) => (known ? !known.has(page.id) : page.hidden_in_areas !== true));
  if (late.length === 0) return false;
  return (await deps.db.update('items', { ...own, status: 'ready', rewriting: false }, { rewriting: true })) > 0;
}

/** The rows that list this save as a page of another. */
const asPage = (job: Ids) => ({ user_id: job.user_id, child_item_id: job.item_id, kind: 'combined', in_guide: true });

/**
 * At the end of a save's own read: the save it is a page of, when that one was written without
 * it and is now marked to be written again.
 */
export async function pageLate(job: Ids, deps: DbOnly): Promise<string | null> {
  const [row] = await deps.db.select<{ parent_item_id: string }>('item_relations', { ...asPage(job), status: 'accepted' }, { columns: 'parent_item_id', limit: 1 });
  if (!row) return null;
  return (await claimLate({ item_id: row.parent_item_id, user_id: job.user_id }, deps)) ? row.parent_item_id : null;
}

/**
 * A save that could not be read is a page of nothing and hidden behind nothing: it is a save of
 * its own, where "Try again" is. Nothing shows it as a page, since only what was read is taken in.
 */
export async function leavePages(job: Ids, deps: DbOnly): Promise<void> {
  await deps.db.remove('item_relations', asPage(job));
  await deps.db.update('items', { id: job.item_id, user_id: job.user_id, hidden_in_areas: true }, { hidden_in_areas: false });
}

type Steps = Pick<Runner, 'step' | 'isStageFailure'> & Partial<Pick<Runner, 'wait'>>;
/** The same runner with every step and timer named apart, so that one job can run another's steps (or its own again). */
export function named<R extends Steps>(runner: R, prefix: string): R {
  return { ...runner, step: (name, run) => runner.step(`${prefix}${name}`, run), ...(runner.wait ? { wait: (name: string, seconds: number) => runner.wait!(`${prefix}${name}`, seconds) } : {}) };
}
