// The ids of the demo library's rows. scripts/seed-demo.mjs makes them and writes them down;
// scripts/e2e.mjs hands them to the screen tests, which name a row as ${ID_ITEM_GROCERY}.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const cacheDir = new URL('../node_modules/.cache/scribe-e2e/', import.meta.url);
const idsFile = (account) => new URL(`ids-${account}.json`, cacheDir);

/** The same id for the same account and key on every run. */
export function demoUuid(account, key) {
  const hex = createHash('sha1').update(`scribe-${account}:${key}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** "item:grocery" is ID_ITEM_GROCERY in a flow. */
export const idVariable = (key) => `ID_${key.replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase()}`;

export function saveDemoIds(account, ids) {
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(idsFile(account), `${JSON.stringify(ids, null, 2)}\n`);
}

/** Variable name to id for one account's library, as its last seeding wrote it. */
export function demoIdVariables(account) {
  if (!existsSync(idsFile(account))) throw new Error(`The ${account} library has not been seeded: run node scripts/seed-demo.mjs --account ${account}`);
  const ids = JSON.parse(readFileSync(idsFile(account), 'utf8'));
  return Object.fromEntries(Object.entries(ids).map(([key, id]) => [idVariable(key), id]));
}
