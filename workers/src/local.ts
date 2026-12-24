// The pipeline on this machine, for development and screen tests. There is no queue and no
// Lambda here: `capture` (in local queue mode) leaves a queued ingest row in job_log, and this
// loop picks it up and runs the same stages the durable function runs.
//
// It refuses any address that is not this machine. By default it uses the stand-in model; set
// SCRIBE_AI=openai and OPENAI_API_KEY in your shell to try the real models against local data.
import type { SupabaseConfig } from './job-log';
import { createFakeAi } from './pipeline/ai-fake';
import { createOpenAiAi } from './pipeline/ai-openai';
import { createRestDb } from './pipeline/rest-db';
import { runPipeline } from './pipeline/run';
import type { PipelineDeps } from './pipeline/types';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
type QueuedJob = { id: string; item_id: string | null; user_id: string | null };

export async function runLocalWorker(options: SupabaseConfig & { pollMs?: number; once?: boolean; log?: (line: string) => void }): Promise<void> {
  const host = new URL(options.supabaseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) throw new Error(`Refusing to use ${host}: the local worker only talks to this machine.`);
  const log = options.log ?? console.log;
  const real = process.env.SCRIBE_AI === 'openai' && process.env.OPENAI_API_KEY;
  const deps: PipelineDeps = {
    db: createRestDb(options),
    ai: real ? createOpenAiAi(process.env.OPENAI_API_KEY!) : createFakeAi(),
    now: () => new Date().toISOString(),
  };
  log(`local worker: watching ${options.supabaseUrl} with the ${real ? 'real models' : 'stand-in model'}`);

  const running = new Set<Promise<void>>();
  const sweep = async () => {
    const queued = await deps.db.select<QueuedJob>('job_log', { stage: 'ingest', status: 'queued' }, { columns: 'id,item_id,user_id', limit: 20 });
    for (const row of queued) {
      if (!row.item_id || !row.user_id) continue;
      // Claimed in one statement, so a second worker cannot take the same job.
      if ((await deps.db.update('job_log', { id: row.id, status: 'queued' }, { status: 'running' })) !== 1) continue;
      const started = Date.now();
      const job = runPipeline({ job_id: row.id, item_id: row.item_id, user_id: row.user_id }, async () => deps)
        .then((result) => log(`local worker: ${row.item_id} ${result.status} in ${Date.now() - started} ms`))
        .catch((error: Error) => log(`local worker: ${row.item_id} crashed (${error.message})`));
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
