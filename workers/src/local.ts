// The pipeline on this machine, for development and screen tests. There is no queue and no
// Lambda here: `capture` (in local queue mode) leaves a queued row in job_log (ingest, cover or
// rewrite, rewrite_original, reindex, combine or goal, and for a recording segment or retranscribe; `account` leaves one for an
// account to remove), and this loop picks it up and runs the same code the functions run.
//
// It refuses any address that is not this machine. By default it uses the stand-in model; set
// SCRIBE_AI=openai and OPENAI_API_KEY in your shell to try the real models against local data.
// Links are read by the stand-in reader too; set SUPADATA_API_KEY to read real links.
import type { SupabaseConfig } from './job-log';
import { createFakeResolver, createMediaResolver } from './links/media-resolver';
import { createGuardedFetch } from './links/ssrf';
import { createSupadata } from './links/supadata';
import { pdfReader } from './pdf/lazy';
import { LEAVE_GRACE_SECONDS, runAccount } from './pipeline/account';
import { createFakeAi } from './pipeline/ai-fake';
import { createOpenAiAi } from './pipeline/ai-openai';
import { runCombine } from './pipeline/combine';
import { regenerateCover } from './pipeline/cover';
import { runGoalTag } from './pipeline/goal-tag';
import { createRestDb } from './pipeline/rest-db';
import { sweep, type SweepResult } from './sweeper-core';
import { loadSegments } from './pipeline/recording';
import { runRetranscribe } from './pipeline/retranscribe';
import { runReindex } from './pipeline/reindex';
import { runRewrite } from './pipeline/rewrite';
import { runPipeline } from './pipeline/run';
import { transcribeSegment } from './pipeline/segment';
import type { PipelineDeps } from './pipeline/types';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
type QueuedJob = { id: string; stage: string; item_id: string | null; area_id: string | null; goal_id: string | null; user_id: string | null };
const STAGES = ['ingest', 'cover', 'rewrite', 'rewrite_original', 'reindex', 'segment', 'retranscribe', 'combine', 'goal', 'account'] as const;

/**
 * A queued `segment` row here does not say which segment (the queue message does, and there is
 * no queue on this machine), so it transcribes every segment of that recording that is waiting.
 */
async function localSegments(job: { job_id: string; item_id: string; user_id: string }, deps: PipelineDeps): Promise<{ status: string }> {
  let done = 0;
  for (const segment of (await loadSegments(job, deps)).filter((entry) => entry.status === 'queued')) {
    const result = await transcribeSegment({ ...job, ord: Number(segment.ord) }, deps).catch(() => ({ status: 'failed' as const }));
    if (result.status === 'done') done += 1;
  }
  // Another row's turn may have taken them all: this one is finished either way.
  await deps.db.update('job_log', { id: job.job_id, status: 'running' }, { status: 'done', finished_at: deps.now() });
  return { status: `done (${done})` };
}

/**
 * A queued `account` row here does not say when the person asked (the queue message does), so
 * that is read from their profile as the job is picked up. Then it is the same job: it waits
 * out the Undo and removes the account only if the profile still holds that moment.
 */
async function localAccount(job: { job_id: string; user_id: string }, deps: PipelineDeps, graceSeconds: number): Promise<{ status: string }> {
  const [profile] = await deps.db.select<{ delete_requested_at: string | null }>('profiles', { id: job.user_id }, { columns: 'delete_requested_at', limit: 1 });
  if (!profile?.delete_requested_at) {
    await deps.db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: deps.now() });
    return { status: 'kept' };
  }
  return runAccount({ v: 1, kind: 'account', ...job, requested_at: new Date(profile.delete_requested_at).toISOString() }, async () => deps, {
    step: (_name, run) => run(),
    wait: () => new Promise((resolve) => setTimeout(resolve, graceSeconds * 1000)),
  });
}

export async function runLocalWorker(
  options: SupabaseConfig & { pollMs?: number; once?: boolean; leaveGraceSeconds?: number; log?: (line: string) => void; samplePicture?: (prompt: string, index: number) => Promise<Uint8Array>; sampleThumb?: (platform: string) => Promise<Uint8Array | null> },
): Promise<void> {
  const host = new URL(options.supabaseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to use ${host}: the local worker only talks to this machine.`);
  const log = options.log ?? console.log;
  const real = process.env.SCRIBE_AI === 'openai' && process.env.OPENAI_API_KEY;
  const supadataKey = process.env.SUPADATA_API_KEY;
  const deps: PipelineDeps = {
    db: createRestDb(options),
    links: supadataKey
      ? createMediaResolver({ supadata: createSupadata({ apiKey: supadataKey, fetch: (input, init) => fetch(input, init) }), guardedFetch: createGuardedFetch() })
      : createFakeResolver({ samplePicture: options.sampleThumb }),
    ai: real ? createOpenAiAi(process.env.OPENAI_API_KEY!) : createFakeAi({ samplePicture: options.samplePicture }),
    pdf: pdfReader,
    now: () => new Date().toISOString(),
  };
  log(`local worker: watching ${options.supabaseUrl} with the ${real ? 'real models' : 'stand-in model'} and the ${supadataKey ? 'real link reader' : 'stand-in link reader'}`);

  const running = new Set<Promise<void>>();
  const sweep = async () => {
    const queued = await deps.db.select<QueuedJob>('job_log', { stage: STAGES, status: 'queued' }, { columns: 'id,stage,item_id,area_id,goal_id,user_id', limit: 20 });
    for (const row of queued) {
      const subject = row.stage === 'account' ? row.user_id : row.stage === 'cover' ? row.area_id : row.stage === 'goal' ? row.goal_id : row.item_id;
      if (!subject || !row.user_id) continue;
      // Claimed in one statement, so a second worker cannot take the same job.
      if ((await deps.db.update('job_log', { id: row.id, status: 'queued' }, { status: 'running' })) !== 1) continue;
      const started = Date.now();
      const getDeps = async () => deps;
      const work: Promise<{ status: string }> =
        row.stage === 'account'
          ? localAccount({ job_id: row.id, user_id: row.user_id }, deps, options.leaveGraceSeconds ?? LEAVE_GRACE_SECONDS)
          : row.stage === 'cover'
          ? regenerateCover({ job_id: row.id, area_id: subject, user_id: row.user_id }, deps)
          : row.stage === 'goal'
            ? runGoalTag({ job_id: row.id, goal_id: subject, user_id: row.user_id }, getDeps)
          : row.stage === 'combine'
            ? runCombine({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps)
          : row.stage === 'rewrite' || row.stage === 'rewrite_original'
            ? runRewrite({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps)
          : row.stage === 'reindex'
            ? runReindex({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps)
            : row.stage === 'retranscribe'
              ? runRetranscribe({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps)
              : row.stage === 'segment'
                ? localSegments({ job_id: row.id, item_id: subject, user_id: row.user_id }, deps)
                : runPipeline({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps);
      const job = work
        .then((result) => log(`local worker: ${row.stage} ${subject} ${result.status} in ${Date.now() - started} ms`))
        .catch((error: Error) => log(`local worker: ${row.stage} ${subject} crashed (${error.message})`));
      running.add(job);
      void job.finally(() => running.delete(job));
    }
  };

  for (;;) {
    try {
      await sweep();
    } catch (error) {
      log(`local worker: could not read the queue (${(error as Error).message})`);
    }
    if (options.once) {
      await Promise.all(running);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 400));
  }
}

/**
 * One pass of the daily sweeper against the local stack (see sweeper-core.ts). `now` can be moved
 * forward to see what happens to a recording once its seven days are over. A recording it closes
 * is read by the local worker, which watches the job log.
 */
export async function runLocalSweep(options: { supabaseUrl: string; serviceKey: string; now?: string }): Promise<SweepResult> {
  return sweep({ db: createRestDb(options), now: () => options.now ?? new Date().toISOString() });
}
