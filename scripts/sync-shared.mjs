// Copies packages/shared/src into supabase/functions/_shared/shared for the Edge Functions.
//
// Edge Functions are bundled from supabase/functions only, and importing a file outside that
// folder is not a documented deploy path. So the shared schemas, prompts and helpers are copied
// in, with one change: Deno needs the file extension on relative imports.
//
//   node scripts/sync-shared.mjs           write the copy
//   node scripts/sync-shared.mjs --check   exit 1 when the copy is stale (CI and the unit tests)
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SOURCE = fileURLToPath(new URL('../packages/shared/src/', import.meta.url));
const TARGET = fileURLToPath(new URL('../supabase/functions/_shared/shared/', import.meta.url));
const HEADER = (name) => `// GENERATED from packages/shared/src/${name} by scripts/sync-shared.mjs. Do not edit: change the source and run \`npm run sync:shared\`.\n`;

/** { 'triage.ts': '<contents>' } for every shared module. */
export function renderShared() {
  const files = {};
  for (const name of readdirSync(SOURCE).filter((file) => file.endsWith('.ts')).sort()) {
    const source = readFileSync(SOURCE + name, 'utf8');
    files[name] = HEADER(name) + source.replace(/(from\s+')(\.\/[^']+?)(';)/g, (_all, head, path, tail) => `${head}${path}.ts${tail}`);
  }
  return files;
}

/** Names of files that differ from what renderShared would write. */
export function staleFiles() {
  const wanted = renderShared();
  const onDisk = existsSync(TARGET) ? readdirSync(TARGET) : [];
  const stale = Object.keys(wanted).filter((name) => !onDisk.includes(name) || readFileSync(TARGET + name, 'utf8') !== wanted[name]);
  return [...stale, ...onDisk.filter((name) => !(name in wanted))];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes('--check')) {
    const stale = staleFiles();
    if (stale.length > 0) {
      console.error(`supabase/functions/_shared/shared is stale (${stale.join(', ')}). Run \`npm run sync:shared\`.`);
      process.exit(1);
    }
    console.log('supabase/functions/_shared/shared is up to date.');
  } else {
    rmSync(TARGET, { recursive: true, force: true });
    mkdirSync(TARGET, { recursive: true });
    const files = renderShared();
    for (const [name, contents] of Object.entries(files)) writeFileSync(TARGET + name, contents);
    console.log(`Wrote ${Object.keys(files).length} files to supabase/functions/_shared/shared.`);
  }
}
