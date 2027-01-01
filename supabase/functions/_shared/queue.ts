// Queuing a pipeline job from a function that is not `capture` (M18: Ask's edits have the save
// chunked again, so Ask finds the new words). The settings are the ones `capture` reads, from the
// same environment: on a hosted project the SQS key and queue, on this machine the local queue
// (SCRIBE_QUEUE_MODE=local, honoured only when the project address is local).
//
// A job is a `job_log` row, written with the server key, and on SQS a message. A job that could
// not be sent is marked failed, and the caller undoes what it wrote.
import { isLocalUrl } from './settings.ts';
import { sendMessage, type SqsConfig } from './sqs.ts';
import type { Rest } from './rest.ts';

export type Queue = { mode: 'local' } | { mode: 'sqs'; config: SqsConfig };

/** The queue as the environment describes it, or the names of the settings that are missing. */
export function loadQueue(env: { get(name: string): string | undefined }, supabaseUrl: string | undefined): Queue | { missing: string[] } {
  if (isLocalUrl(supabaseUrl) && env.get('SCRIBE_QUEUE_MODE') === 'local') return { mode: 'local' };
  const config = {
    accessKeyId: env.get('SCRIBE_AWS_ACCESS_KEY_ID'),
    secretAccessKey: env.get('SCRIBE_AWS_SECRET_ACCESS_KEY'),
    region: env.get('SCRIBE_AWS_REGION'),
    queueUrl: env.get('SCRIBE_SQS_QUEUE_URL'),
  };
  const names: Record<keyof SqsConfig, string> = { accessKeyId: 'SCRIBE_AWS_ACCESS_KEY_ID', secretAccessKey: 'SCRIBE_AWS_SECRET_ACCESS_KEY', region: 'SCRIBE_AWS_REGION', queueUrl: 'SCRIBE_SQS_QUEUE_URL' };
  const missing = (Object.keys(names) as (keyof SqsConfig)[]).filter((key) => !config[key]).map((key) => names[key]);
  return missing.length > 0 ? { missing } : { mode: 'sqs', config: config as SqsConfig };
}

export type QueueDeps = { queue: Queue; server: Pick<Rest, 'insert' | 'update'>; fetch: typeof fetch; now: () => Date };

/** Records a job and sends it. False when it could not be queued; the caller undoes its own writes. */
export async function queueJob(deps: QueueDeps, job: { id: string; userId: string; stage: string; subject: { item_id?: string }; message: unknown }): Promise<boolean> {
  const recorded = await deps.server.insert('job_log', { id: job.id, user_id: job.userId, ...job.subject, stage: job.stage, status: 'queued' });
  let reason = recorded.ok ? null : `job_log insert failed with ${recorded.status}`;
  if (!reason && deps.queue.mode === 'sqs') {
    try {
      await sendMessage(deps.queue.config, JSON.stringify(job.message), { fetch: deps.fetch, now: deps.now });
    } catch (error) {
      reason = error instanceof Error ? error.message : 'queue send failed';
    }
  }
  if (!reason) return true;
  console.error('could not queue the job', { stage: job.stage, job_id: job.id, reason });
  if (recorded.ok) await deps.server.update(`job_log?id=eq.${job.id}`, { status: 'failed', error: reason.slice(0, 500), finished_at: deps.now().toISOString() });
  return false;
}
