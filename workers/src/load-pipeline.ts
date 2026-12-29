// The real database, models and link reader, built once per container and shared by the
// functions that read saves. A failed load is not kept, so the next step or job asks again.
import { loadOpenAiKey, loadSupabaseConfig, loadSupadataKey } from './config';
import { createMediaResolver } from './links/media-resolver';
import { createGuardedFetch } from './links/ssrf';
import { createSupadata, lazySupadata, type Supadata } from './links/supadata';
import { createOpenAiAi } from './pipeline/ai-openai';
import { createRestDb } from './pipeline/rest-db';
import { createExpoPush } from './push';
import type { PipelineDeps } from './pipeline/types';

let supadata: Promise<Supadata> | undefined;
/** The link reader's client, built when the first link is read. A failed key read is not kept. */
function loadSupadata(): Promise<Supadata> {
  supadata ??= loadSupadataKey()
    .then((apiKey) => createSupadata({ apiKey, fetch: (input, init) => fetch(input, init) }))
    .catch((error) => {
      supadata = undefined;
      throw error;
    });
  return supadata;
}

let pipeline: Promise<PipelineDeps> | undefined;

export function loadPipeline(): Promise<PipelineDeps> {
  pipeline ??= Promise.all([loadSupabaseConfig(), loadOpenAiKey()])
    .then(([config, apiKey]) => ({
      db: createRestDb(config),
      ai: createOpenAiAi(apiKey),
      links: createMediaResolver({ supadata: lazySupadata(loadSupadata), guardedFetch: createGuardedFetch() }),
      push: createExpoPush((input, init) => fetch(input, init)),
      now: () => new Date().toISOString(),
    }))
    .catch((error) => {
      pipeline = undefined;
      throw error;
    });
  return pipeline;
}
