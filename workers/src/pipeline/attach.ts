// Something added to a recording (M14). `capture` lists what was added as the recording's pages
// (item_relations, kind 'combined', `in_guide`, each with the second it was attached at) and
// marks the recording `rewriting`; this is the `combine` job for a save that is a recording.
//
// A recording stays a recording. Its transcript, its audio, its typed notes and its view are its
// own; nothing here writes `raw_text`. The job waits for what is still being read, writes the
// recording up again with what was added shown to the model (`understand` loads it), chunks it
// again so Ask finds what the attachments say, and takes them out of their Areas. If it cannot
// be written, what was being added is unlisted and is a save of its own again, and the recording
// is as it was. The same job runs when a page was taken out (Undo): the recording is written
// again without it.
//
// A recording can be given attachments before it has been read: the recorder attaches while it
// runs. `capture` then only writes the rows. The recording's own read takes in what is ready by
// then, and `attachLate` (run at the end of that read) starts this job for anything that was
// still on its way.
import { TranscriptData } from '@scribe/shared/understand';

import type { CombineResult } from './combine';
import { attachedRows, loadAttached } from './recording';
import type { Runner } from './run';
import { embed, fileShown, type Job, understand } from './stages';
import type { PipelineDeps } from './types';

/** How long a save waits for what is still being read: a look every few seconds, for three minutes. */
export const COMBINE_WAIT_SECONDS = 3;
export const COMBINE_WAIT_ROUNDS = 60;

type AttachRunner = Pick<Runner, 'step' | 'isStageFailure'> & Partial<Pick<Runner, 'wait'>>;
const settledStatus = (status: string) => status === 'ready' || status === 'failed';

/** The attachments the recording's view already shows. */
async function shown(job: Job, deps: PipelineDeps): Promise<Set<string>> {
  const [row] = await deps.db.select<{ view_data: unknown }>('items', { id: job.item_id, user_id: job.user_id }, { columns: 'view_data', limit: 1 });
  const data = TranscriptData.safeParse(row?.view_data);
  return new Set(data.success ? (data.data.attached ?? []).map((entry) => entry.item_id) : []);
}

/** Unlists these saves, shows them in their Areas again, and files one that never was where the recording is. */
async function giveBack(job: Job, deps: PipelineDeps, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await deps.db.remove('item_relations', { user_id: job.user_id, parent_item_id: job.item_id, kind: 'combined', in_guide: true, child_item_id: [...ids] });
  await deps.db.update('items', { id: [...ids], user_id: job.user_id }, { hidden_in_areas: false });
  const where = await deps.db.select<{ area_id: string }>('item_areas', { item_id: job.item_id, user_id: job.user_id }, { columns: 'area_id' });
  for (const id of ids) await fileShown({ ...job, item_id: id }, deps, where.map((link) => link.area_id));
}

/** A recording that could not be read at all: nothing stays hidden behind it. */
export async function releaseAttached(job: Job, deps: PipelineDeps): Promise<void> {
  const [row] = await deps.db.select<{ type: string }>('items', { id: job.item_id, user_id: job.user_id }, { columns: 'type', limit: 1 });
  if (row?.type !== 'recording') return;
  await giveBack(job, deps, (await attachedRows(job, deps)).map((entry) => entry.child_item_id));
}

/**
 * At the end of a recording's own read: true when something listed on it is not in its view yet
 * (it was still being read), and the recording is now marked to be written once more.
 */
export async function attachLate(job: Job, deps: PipelineDeps): Promise<boolean> {
  const [row] = await deps.db.select<{ type: string }>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: 'type', limit: 1 });
  if (row?.type !== 'recording') return false;
  const listed = (await attachedRows(job, deps)).map((entry) => entry.child_item_id);
  if (listed.length === 0) return false;
  const known = await shown(job, deps);
  const late = listed.filter((id) => !known.has(id));
  // What the read already took in is a page now: out of its Area, if it was not from the start.
  const taken = listed.filter((id) => known.has(id));
  if (taken.length > 0) await deps.db.update('items', { id: taken, user_id: job.user_id }, { hidden_in_areas: true });
  if (late.length === 0) return false;
  // One statement marks it, so this and an add that arrives at the same moment start one write between them.
  return (await deps.db.update('items', { id: job.item_id, user_id: job.user_id, status: 'ready', rewriting: false, deleted_at: null }, { rewriting: true })) > 0;
}

/** `log`: whether the job has a row of its own in job_log (it has none when a recording's read starts it). */
export async function runAttach(job: Job, getDeps: () => Promise<PipelineDeps>, runner: AttachRunner, options: { log: boolean }): Promise<CombineResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owner = { user_id: job.user_id };
  const log = async (deps: PipelineDeps, patch: Record<string, unknown>) => {
    if (options.log) await deps.db.update('job_log', { id: job.job_id }, patch);
  };
  let fresh: string[] = [];

  const failed = async (detail: string): Promise<CombineResult> => {
    await stage('attach-failed', async (deps) => {
      await giveBack(job, deps, fresh);
      await deps.db.update('items', { id: job.item_id, ...owner }, { rewriting: false });
      await log(deps, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
    return { item_id: job.item_id, status: 'failed' };
  };

  try {
    await stage('attach-start', (deps) => log(deps, { status: 'running' }));
    // What was added may still be on its way through the pipeline.
    for (let round = 0; round < COMBINE_WAIT_ROUNDS; round++) {
      const pending = await stage(`combine-pending-${round}`, async (deps) => (await loadAttached(job, deps)).filter((thing) => !settledStatus(thing.status)).length);
      if (pending === 0 || !runner.wait) break;
      await runner.wait(`combine-wait-${round}`, COMBINE_WAIT_SECONDS);
    }

    fresh = await stage('attach-gather', async (deps) => {
      const listed = (await attachedRows(job, deps)).map((entry) => entry.child_item_id);
      const ready = (await loadAttached(job, deps)).filter((thing) => thing.status === 'ready').map((thing) => thing.id);
      // Gone, unreadable, or never arrived: a save of its own again.
      await giveBack(job, deps, listed.filter((id) => !ready.includes(id)));
      const known = await shown(job, deps);
      return ready.filter((id) => !known.has(id));
    });

    const understood = await stage('attach-understand', (deps) => understand(job, deps, { again: true }));
    if ('skipped' in understood) return { item_id: job.item_id, status: 'skipped' };
    if ('failed' in understood) return await failed(understood.failed);
    const embedded = await stage('attach-embed', (deps) => embed(job, deps, { quiet: true }));
    if ('skipped' in embedded) return { item_id: job.item_id, status: 'skipped' };
    if ('failed' in embedded) return await failed(embedded.failed);

    await stage('attach-done', async (deps) => {
      // Out of their Areas first: when the recording is no longer being written, all of it is done.
      const pages = (await attachedRows(job, deps)).map((entry) => entry.child_item_id);
      if (pages.length > 0) await deps.db.update('items', { id: pages, ...owner }, { hidden_in_areas: true });
      await deps.db.update('items', { id: job.item_id, ...owner }, { rewriting: false });
      await log(deps, { status: 'done', finished_at: deps.now() });
    });
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    return failed(error instanceof Error ? error.message : 'unknown error');
  }
}
