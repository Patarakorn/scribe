// The pipeline on this machine, for development and screen tests. There is no queue and no
// Lambda here: `capture` (in local queue mode) leaves a queued row in job_log (ingest, cover or
// rewrite), and this loop picks it up and runs the same code the durable function runs.
//
// It refuses any address that is not this machine. By default it uses the stand-in model; set
// SCRIBE_AI=openai and OPENAI_API_KEY in your shell to try the real models against local data.
// Links are read by the stand-in reader too; set SUPADATA_API_KEY to read real links.
import type { SupabaseConfig } from './job-log';
import { createFakeResolver, createMediaResolver } from './links/media-resolver';
import { createGuardedFetch } from './links/ssrf';
import { createSupadata } from './links/supadata';
import { createFakeAi } from './pipeline/ai-fake';
import { createOpenAiAi } from './pipeline/ai-openai';
import { regenerateCover } from './pipeline/cover';
import { createRestDb } from './pipeline/rest-db';
import { runRewrite } from './pipeline/rewrite';
import { runPipeline } from './pipeline/run';
import type { PipelineDeps } from './pipeline/types';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
type QueuedJob = { id: string; stage: string; item_id: string | null; area_id: string | null; user_id: string | null };
const STAGES = ['ingest', 'cover', 'rewrite'] as const;

export async function runLocalWorker(
  options: SupabaseConfig & { pollMs?: number; once?: boolean; log?: (line: string) => void; samplePicture?: (prompt: string, index: number) => Promise<Uint8Array>; sampleThumb?: (platform: string) => Promise<Uint8Array | null> },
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
    now: () => new Date().toISOString(),
  };
  log(`local worker: watching ${options.supabaseUrl} with the ${real ? 'real models' : 'stand-in model'} and the ${supadataKey ? 'real link reader' : 'stand-in link reader'}`);

  const running = new Set<Promise<void>>();
  const sweep = async () => {
    const queued = await deps.db.select<QueuedJob>('job_log', { stage: STAGES, status: 'queued' }, { columns: 'id,stage,item_id,area_id,user_id', limit: 20 });
    for (const row of queued) {
      const subject = row.stage === 'cover' ? row.area_id : row.item_id;
      if (!subject || !row.user_id) continue;
      // Claimed in one statement, so a second worker cannot take the same job.
      if ((await deps.db.update('job_log', { id: row.id, status: 'queued' }, { status: 'running' })) !== 1) continue;
      const started = Date.now();
      const getDeps = async () => deps;
      const work: Promise<{ status: string }> =
        row.stage === 'cover'
          ? regenerateCover({ job_id: row.id, area_id: subject, user_id: row.user_id }, deps)
          : row.stage === 'rewrite'
            ? runRewrite({ job_id: row.id, item_id: subject, user_id: row.user_id }, getDeps)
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
