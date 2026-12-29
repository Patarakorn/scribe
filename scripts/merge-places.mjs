// The one-off clean-up after M11: joins saved places that are the same real place but were
// written before places were matched across saves. Rows with the same name and neighbourhood
// (compared without case, accents or punctuation, with "&" read as "and") get one merge_id and
// one position, per person. A shorter or longer name ("Ember & Oak", "Ember & Oak Steakhouse") is
// not the same name to this script: rename one in the app and run it again. A place the person renamed or moved keeps what they gave it; removed
// places are left alone; places with one name in two parts of the world stay apart.
//
//   node scripts/merge-places.mjs                    says what it would merge on the LOCAL stack. Writes nothing.
//   node scripts/merge-places.mjs --write            merges on the local stack
//   node scripts/merge-places.mjs --user <user id>   one person only
//   node scripts/merge-places.mjs --hosted --user <user id>           says what it would merge on the hosted project
//   node scripts/merge-places.mjs --hosted --user <user id> --write   merges there
//
// Without --hosted it refuses any address that is not this machine. With --hosted it needs --user
// (one person at a time), reads the project's secret key from the Supabase CLI in memory, as
// scripts/make-acceptance-account.mjs does, and never prints or stores it. Run it without --write
// first and read what it prints. Running it twice changes nothing the second time.
// Place names are printed: they are the person's own data, so keep the output to yourself.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { bundleWorker } from './bundle-worker.mjs';
import { assertLocal, localStack } from './local-stack.mjs';

const run = promisify(execFile);
const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const args = process.argv.slice(2);
const KNOWN = new Set(['--write', '--hosted', '--user']);
const flag = (name) => args.includes(name);
const valueOf = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

for (const [index, arg] of args.entries()) {
  if (KNOWN.has(arg) || args[index - 1] === '--user') continue;
  console.error(`Unknown option ${arg}. See the top of scripts/merge-places.mjs.`);
  process.exit(2);
}
const userId = valueOf('--user');
if (flag('--user') && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId ?? '')) {
  console.error('--user needs a user id (a UUID).');
  process.exit(2);
}
const write = flag('--write');
const hosted = flag('--hosted');

async function hostedProject() {
  if (!userId) throw new Error('--hosted needs --user <user id>: the hosted project is cleaned one person at a time.');
  let stdout;
  try {
    ({ stdout } = await run('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json'], { maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`supabase projects api-keys failed (${error.code ?? 'error'})`);
  }
  const keys = JSON.parse(stdout);
  const secret = Array.isArray(keys) ? keys.find((key) => key.type === 'secret' && key.name === 'default')?.api_key : undefined;
  if (!secret || !secret.startsWith('sb_secret_')) throw new Error("the Supabase CLI did not return the project's default secret key");
  return { supabaseUrl: `https://${PROJECT_REF}.supabase.co`, serviceKey: secret };
}

function localProject() {
  const { url, secretKey } = localStack();
  // Said twice on purpose: nothing but this machine is written to unless --hosted was given.
  assertLocal(url);
  return { supabaseUrl: url, serviceKey: secretKey };
}

let project;
try {
  project = hosted ? await hostedProject() : localProject();
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

const { mergePlaces } = await bundleWorker('merge-places.ts');
const done = await mergePlaces({ ...project, userId, write });

const where = hosted ? 'the hosted project' : 'the local stack';
const at = (location) => (location ? `${location.geocode_status} at ${location.lat.toFixed(4)}, ${location.lng.toFixed(4)}` : 'not on the map yet');
let places = 0;
let rows = 0;
for (const person of done) {
  console.log(`person ${person.userId}`);
  for (const merge of person.merges) {
    places += 1;
    rows += merge.changes.length;
    console.log(`  ${merge.name}${merge.where ? ` (${merge.where})` : ''}: ${merge.ids.length} rows become one place, ${at(merge.location)}; ${merge.changes.length} ${merge.changes.length === 1 ? 'row' : 'rows'} to change`);
  }
}
if (places === 0) console.log(`Nothing to merge on ${where}.`);
else if (write) console.log(`Merged ${places} ${places === 1 ? 'place' : 'places'} on ${where}: ${rows} ${rows === 1 ? 'row' : 'rows'} changed.`);
else console.log(`Dry run on ${where}: ${places} ${places === 1 ? 'place' : 'places'} would be merged (${rows} ${rows === 1 ? 'row' : 'rows'} changed). Nothing was written. Add --write to merge.`);
