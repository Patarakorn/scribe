// Runs the ingest pipeline against the LOCAL Supabase stack (see workers/src/local.ts).
//
//   npm run worker:local            keep watching for queued saves
//   npm run worker:local -- --once  run what is queued now, then exit
//
// The worker is TypeScript, so it is bundled first, the same way SAM bundles the Lambda.
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const outfile = `${root}workers/.local/worker.mjs`;
await build({
  entryPoints: [`${root}workers/src/local.ts`],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  logLevel: 'warning',
});

const { url, secretKey } = localStack();
assertLocal(url);
const { runLocalWorker } = await import(pathToFileURL(outfile).href);
await runLocalWorker({ supabaseUrl: url, serviceKey: secretKey, once: process.argv.includes('--once') });
