// The `retranscribe` job (PRD 7.3, "Transcribe again"): every segment that still has its audio
// is transcribed once more, then the transcript is stitched and the page written again. The
// save stays ready and readable the whole time; items.rewriting is what the app shows.
//
// A segment whose second transcription fails keeps the text it had: trying again must never
// leave a recording with less than before.
import { hear, loadSegments, SIDE_BY_SIDE, sideBySide, stitch } from './recording';
import type { Runner } from './run';
import { embed, type Job, loadItem, understand, leaveDeleted } from './stages';
import { type PipelineDeps, PermanentError } from './types';

export type RetranscribeResult = { item_id: string; status: 'ready' | 'failed' | 'skipped' };

const inline: Pick<Runner, 'step'> = { step: (_name, run) => run() };
/** Segments transcribed in one step. */
const BATCH = 24;

async function hearAgain(job: Job, deps: PipelineDeps, ords: readonly number[]): Promise<number> {
  const segments = (await loadSegments(job, deps)).filter((segment) => ords.includes(Number(segment.ord)) && segment.audio_path);
  const heard = await sideBySide(segments, SIDE_BY_SIDE, async (segment) => {
    const own = { id: segment.id, user_id: job.user_id };
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        // No context from the segment before: the segments are heard side by side.
        const answer = await hear(segment, deps, null);
        await deps.db.update('recording_segments', own, { status: 'done', text: answer.text, error: null });
        return true;
      } catch (error) {
        if (error instanceof PermanentError) break;
      }
    }
    await deps.db.update('recording_segments', own, { status: segment.text ? 'done' : 'failed' });
    return false;
  });
  return heard.filter(Boolean).length;
}

export async function runRetranscribe(job: Job, getDeps: () => Promise<PipelineDeps>, runner: Pick<Runner, 'step' | 'isStageFailure'> = inline): Promise<RetranscribeResult> {
  const stage = <T>(name: string, run: (deps: PipelineDeps) => Promise<T>) => runner.step(name, async () => run(await getDeps()));
  const owned = { id: job.item_id, user_id: job.user_id };

  const close = (status: 'done' | 'failed', detail: string | null) =>
    stage(status === 'done' ? 'retranscribe-done' : 'retranscribe-failed', async (deps) => {
      await deps.db.update('items', owned, { rewriting: false });
      await deps.db.update('job_log', { id: job.job_id }, { status, error: detail?.slice(0, 500) ?? null, finished_at: deps.now() });
    });

  try {
    const ords = await stage('retranscribe-start', async (deps) => {
      const item = await loadItem(job, deps);
      if (!item) return null;
      await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });
      if (item.type !== 'recording' || item.audio_deleted_at) return [];
      return (await loadSegments(job, deps)).filter((segment) => segment.audio_path).map((segment) => Number(segment.ord));
    });
    if (ords === null) {
      // Deleted meanwhile: if it comes back (Undo), it is not left being transcribed.
      await stage('retranscribe-deleted', (deps) => leaveDeleted(job, deps));
      return { item_id: job.item_id, status: 'skipped' };
    }
    if (ords.length === 0) {
      // The audio is gone: the transcript there is stays as it is.
      await close('done', null);
      return { item_id: job.item_id, status: 'skipped' };
    }

    let heard = 0;
    for (let at = 0; at < ords.length; at += BATCH) heard += await stage(`retranscribe-hear-${at / BATCH}`, (deps) => hearAgain(job, deps, ords.slice(at, at + BATCH)));
    const stitched = await stage('retranscribe-stitch', async (deps) => {
      try {
        return (await stitch(job, deps)) > 0;
      } catch (error) {
        if (error instanceof PermanentError) return false;
        throw error;
      }
    });
    if (!stitched) {
      await close('failed', 'the new transcript was empty');
      return { item_id: job.item_id, status: 'failed' };
    }
    if (heard === 0) {
      // Nothing new was heard, so the transcript is the segments' old text and the page stands.
      await close('failed', 'no segment could be transcribed again');
      return { item_id: job.item_id, status: 'failed' };
    }
    const understood = await stage('retranscribe-understand', (deps) => understand(job, deps, { again: true }));
    if ('skipped' in understood) {
      await stage('retranscribe-deleted', (deps) => leaveDeleted(job, deps));
      return { item_id: job.item_id, status: 'skipped' };
    }
    if ('failed' in understood) {
      await close('failed', understood.failed);
      return { item_id: job.item_id, status: 'failed' };
    }
    const embedded = await stage('retranscribe-embed', (deps) => embed(job, deps, { quiet: true }));
    if ('skipped' in embedded) {
      await stage('retranscribe-deleted', (deps) => leaveDeleted(job, deps));
      return { item_id: job.item_id, status: 'skipped' };
    }
    await close('done', null);
    return { item_id: job.item_id, status: 'ready' };
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    // The transcript as it was stays.
    await close('failed', error instanceof Error ? error.message : 'unknown error');
    return { item_id: job.item_id, status: 'failed' };
  }
}
