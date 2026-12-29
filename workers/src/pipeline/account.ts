// Removing a person who asked to delete their account and data (PRD 14, Profile · Account).
//
// The job waits out the Undo, then looks at the profile again. It removes the account only
// while the profile still carries the very moment this job was queued with: an Undo clears it,
// and asking again later writes a new one that only the newer job matches.
//
// Files first, then the person. Every table hangs off the account and goes with it; the four
// buckets do not, and every path in them starts with the person's id. If this stops halfway the
// same job, or the sweeper, runs it again: each part can run twice and change nothing.
import type { AccountJob } from '@scribe/shared/jobs';
import { BUCKET_DERIVED, BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { BUCKET_COVERS } from '@scribe/shared/covers';
import { BUCKET_AUDIO } from '@scribe/shared/recording';

import type { Db, PipelineDeps } from './types';

/** The Undo is on screen for seven seconds; the request that takes it back may need a few more. */
export const LEAVE_GRACE_SECONDS = 20;
export const BUCKETS = [BUCKET_ORIGINALS, BUCKET_DERIVED, BUCKET_COVERS, BUCKET_AUDIO] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPTH = 6;

/** Every file under a folder, however deep, as paths within the bucket. */
export async function filesUnder(db: Db, bucket: string, prefix: string, depth = 0): Promise<string[]> {
  if (!prefix) throw new Error('listing files needs a folder');
  const paths: string[] = [];
  for (const entry of await db.list(bucket, prefix)) {
    const path = `${prefix}/${entry.name}`;
    if (!entry.folder) paths.push(path);
    else if (depth < MAX_DEPTH) paths.push(...(await filesUnder(db, bucket, path, depth + 1)));
  }
  return paths;
}

/** Deletes every file under a folder. Returns how many there were. */
export async function discardUnder(db: Db, bucket: string, prefix: string): Promise<number> {
  const paths = await filesUnder(db, bucket, prefix);
  if (paths.length > 0) await db.discard(bucket, paths);
  return paths.length;
}

/** Everything of one person: their files in every bucket, then the account and all its rows. */
export async function purgeAccount(userId: string, deps: { db: Db }): Promise<{ files: number }> {
  if (!UUID.test(userId)) throw new Error('removing an account needs its id');
  let files = 0;
  for (const bucket of BUCKETS) files += await discardUnder(deps.db, bucket, userId);
  await deps.db.removeUser(userId);
  return { files };
}

export type AccountRunner = {
  step<T>(name: string, run: () => Promise<T>): Promise<T>;
  wait(name: string, seconds: number): Promise<void>;
};
export type AccountResult = { user_id: string; status: 'removed' | 'kept' };

export async function runAccount(job: AccountJob, getDeps: () => Promise<Pick<PipelineDeps, 'db' | 'now'>>, runner: AccountRunner): Promise<AccountResult> {
  await runner.wait('leave-grace', LEAVE_GRACE_SECONDS);
  return runner.step('leave', async () => {
    const { db, now } = await getDeps();
    const done = () => db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: now() });

    const [profile] = await db.select<{ delete_requested_at: string | null }>('profiles', { id: job.user_id }, { columns: 'delete_requested_at', limit: 1 });
    // No profile means the person is already gone: an earlier try of this step got that far.
    if (profile) {
      const asked = profile.delete_requested_at;
      // Compared as moments: the database writes the same instant with +00:00 where the job has Z.
      const same = typeof asked === 'string' && Date.parse(asked) === Date.parse(job.requested_at);
      if (!same) {
        await done();
        return { user_id: job.user_id, status: 'kept' as const };
      }
    }
    // The job's own row lets go of the person first, so it is still there to be finished.
    await db.update('job_log', { id: job.job_id }, { user_id: null });
    await purgeAccount(job.user_id, { db });
    await done();
    return { user_id: job.user_id, status: 'removed' as const };
  });
}
