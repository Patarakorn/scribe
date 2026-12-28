// Runs the ingest pipeline against the LOCAL Supabase stack (see workers/src/local.ts).
//
//   npm run worker:local            keep watching for queued saves
//   npm run worker:local -- --once  run what is queued now, then exit
//   npm run worker:local -- --sweep [--now 2027-01-10T00:00:00Z]
//                                   one pass of the daily sweeper, as if it were that time, then exit
//
// The worker is TypeScript, so it is bundled first, the same way SAM bundles the Lambda.
import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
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
const { runLocalWorker, runLocalSweep } = await import(pathToFileURL(outfile).href);

if (process.argv.includes('--sweep')) {
  const at = process.argv.indexOf('--now');
  const result = await runLocalSweep({ supabaseUrl: url, serviceKey: secretKey, now: at >= 0 ? new Date(process.argv[at + 1]).toISOString() : undefined });
  console.log(`local sweeper: audio deleted for ${result.audio_deleted}, closed ${result.closed}, removed ${result.removed}`);
  process.exit(0);
}

// Local runs paint nothing: covers come from the stand-in pictures in fixtures/m2/covers, by style.
const styleOf = (prompt) => (/sketch/i.test(prompt) ? 'sketch' : /poster|print/i.test(prompt) ? 'print' : 'painting');
const samplePicture = async (prompt, index) => new Uint8Array(await readFile(`${root}fixtures/m2/covers/${styleOf(prompt)}-${index % 4}.jpg`));

// Local runs fetch nothing either: a link's thumbnail is one of the same stand-in pictures, by site.
const THUMBS = { youtube: 'print-1', instagram: 'painting-2', tiktok: 'painting-0', web: 'sketch-1' };
const sampleThumb = async (platform) => new Uint8Array(await readFile(`${root}fixtures/m2/covers/${THUMBS[platform] ?? THUMBS.web}.jpg`));

await runLocalWorker({ supabaseUrl: url, serviceKey: secretKey, once: process.argv.includes('--once'), samplePicture, sampleThumb });
