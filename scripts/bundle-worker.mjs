// Bundles one of the worker's entry points for this machine, the way SAM bundles the Lambda
// (workers/template.yaml): CommonJS, with PDFium's WebAssembly inside the bundle as bytes.
// CommonJS matters: the PDF reader loads PDFium's CommonJS build (workers/src/pdf/bundled.ts).
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** `entry` is a file under workers/src; the bundle lands in workers/.local. Returns what it exports. */
export async function bundleWorker(entry) {
  const outfile = `${root}workers/.local/${entry.replace(/\.ts$/, '')}.cjs`;
  await build({
    entryPoints: [`${root}workers/src/${entry}`],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    loader: { '.wasm': 'binary' },
    logLevel: 'warning',
  });
  return createRequire(import.meta.url)(outfile);
}
