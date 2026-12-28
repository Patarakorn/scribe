// The sweeper (PRD 7.3, 8.4): once a day it deletes the audio of recordings that ended more
// than seven days ago, keeping their transcripts, and finishes recordings that were never
// stopped (the app was removed, the phone was lost) as far as their audio got.
//
// It runs with the server key over every person's rows, so each change names the owner it read
// with the row. It can run twice and change nothing the second time.
import { JOB_VERSION, type IngestJob } from '@scribe/shared/jobs';
import { audioDeleteAfter, BUCKET_AUDIO } from '@scribe/shared/recording';

import type { Db } from './pipeline/types';

export type SweepDeps = {
  db: Db;
  /** ISO time. */
  now: () => string;
  /** Starts the read of a recording the sweeper closed. Without it the queued job waits for whoever watches the job log. */
  start?: (job: IngestJob) => Promise<void>;
};
export type SweepResult = { audio_deleted: number; closed: number; removed: number };

/** A recording left open this long is not coming back. */
export const ABANDONED_AFTER_HOURS = 48;
const BATCH = 200;

type Owned = { id: string; user_id: string };

export async function sweep(deps: SweepDeps): Promise<SweepResult> {
  const { db } = deps;
  const now = deps.now();
  const result: SweepResult = { audio_deleted: 0, closed: 0, removed: 0 };

  // ------------------------------------------------------------ audio past its seven days
  const expired = await db.select<Owned>('items', { type: 'recording', audio_deleted_at: null, audio_delete_after: { lt: now } }, { columns: 'id,user_id', limit: BATCH });
  for (const item of expired) {
    const mine = { item_id: item.id, user_id: item.user_id };
    const segments = await db.select<{ audio_path: string | null }>('recording_segments', mine, { columns: 'audio_path' });
    const paths = segments.map((segment) => segment.audio_path).filter((path): path is string => typeof path === 'string' && path.startsWith(`${item.user_id}/${item.id}/`));
    // Files first: if this stops halfway, the next run finds the same recording again.
    if (paths.length > 0) await db.discard(BUCKET_AUDIO, paths);
    await db.update('recording_segments', mine, { audio_path: null });
    await db.update('items', { id: item.id, user_id: item.user_id }, { audio_deleted_at: now });
    result.audio_deleted += 1;
  }

  // ------------------------------------------------------------ recordings that were never stopped
  const before = new Date(Date.parse(now) - ABANDONED_AFTER_HOURS * 60 * 60 * 1000).toISOString();
  const abandoned = await db.select<Owned>('items', { type: 'recording', status: 'recording', deleted_at: null, captured_at: { lt: before } }, { columns: 'id,user_id', limit: BATCH });
  for (const item of abandoned) {
    const open = { id: item.id, user_id: item.user_id, status: 'recording' };
    const segments = await db.select<{ t_end_seconds: number | null }>('recording_segments', { item_id: item.id, user_id: item.user_id }, { columns: 't_end_seconds' });
    if (segments.length === 0) {
      // Nothing was ever recorded: there is nothing to keep.
      result.removed += await db.update('items', open, { deleted_at: now });
      continue;
    }
    const seconds = Math.round(segments.reduce((latest, segment) => Math.max(latest, Number(segment.t_end_seconds) || 0), 0));
    // One statement closes it, so a Stop that arrives at the same moment and this cannot both queue a read.
    if ((await db.update('items', open, { status: 'queued', duration_seconds: seconds, recovered_seconds: seconds, audio_delete_after: audioDeleteAfter(new Date(now)) })) !== 1) continue;
    const jobId = crypto.randomUUID();
    await db.insert('job_log', { id: jobId, user_id: item.user_id, item_id: item.id, stage: 'ingest', status: 'queued' });
    await deps.start?.({ v: JOB_VERSION, kind: 'ingest', job_id: jobId, item_id: item.id, user_id: item.user_id });
    result.closed += 1;
  }
  return result;
}
