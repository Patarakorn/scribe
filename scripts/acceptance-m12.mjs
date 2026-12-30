// M12 "Done when" checks that need the server, made the way the app makes them:
//
//   * a paragraph the person edits is stored, marked as theirs, and chunked again, so a question
//     only the new words answer brings the save back in Ask;
//   * a rewrite (a changed context note) keeps the edited words;
//   * "Rewrite from the original" takes the mark off and the edited words go, from the save and from Ask;
//   * another person can do none of it: not edit the words, not rewrite, not reorder the goals,
//     not change an emoji;
//   * goals keep the order the person drags them into.
//
//   node scripts/acceptance-m12.mjs --local     the local stack, the stand-in model
//   node scripts/acceptance-m12.mjs             the hosted project, real models
//
// The local run needs the functions and the worker (`npm run functions:local`, `npm run worker:local`;
// in a cloud session, `scripts/cloud-stack.sh run -- node scripts/acceptance-m12.mjs --local`).
// Each run makes two accounts of its own (`m12-<run>-owner@scribe.test` and `…-other@…`) with
// passwords made here and kept in memory only, and removes them when it ends. The project's secret
// key is read from the Supabase CLI in memory, as scripts/acceptance-m9.mjs does, and is never
// printed or stored. Nothing a model wrote is printed.
// What only a phone can show (the bar, the fields, the drag) is in the screen tests and docs/verify/m12.md.
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const PROJECT_REF = 'thasvikhncxkztmxtqgd';
const BUCKETS = ['originals', 'derived', 'covers', 'audio'];
const READY_MS = local ? 60_000 : 3 * 60_000;

function envFile(name) {
  const path = root + name;
  if (!existsSync(path)) return {};
  return Object.fromEntries(
    readFileSync(path, 'utf8')
      .split('\n')
      .map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/))
      .filter(Boolean)
      .map((match) => [match[1], match[2].replace(/^['"]|['"]$/g, '')]),
  );
}

async function hostedSecretKey() {
  let stdout;
  try {
    ({ stdout } = await promisify(execFile)('supabase', ['projects', 'api-keys', `--remote=${PROJECT_REF}`, '--reveal', '-o', 'json'], { maxBuffer: 4 * 1024 * 1024 }));
  } catch (error) {
    throw new Error(`supabase projects api-keys failed (${error.code ?? 'error'})`);
  }
  const keys = JSON.parse(stdout);
  const secret = Array.isArray(keys) ? keys.find((entry) => entry.type === 'secret' && entry.name === 'default')?.api_key : undefined;
  if (!secret || !secret.startsWith('sb_secret_')) throw new Error("the Supabase CLI did not return the project's default secret key");
  return secret;
}

let url, key, secret;
if (local) {
  ({ url, publishableKey: key, secretKey: secret } = localStack());
  assertLocal(url);
} else {
  const app = envFile('.env.local');
  url = app.EXPO_PUBLIC_SUPABASE_URL;
  key = app.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('.env.local needs EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  if (new URL(url).hostname !== `${PROJECT_REF}.supabase.co`) throw new Error('.env.local does not name the scribe project');
  secret = await hostedSecretKey();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);
const run = Date.now().toString(36);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');

// ------------------------------------------------------------------ the server's own hands
const serverHeaders = { apikey: secret, Authorization: `Bearer ${secret}` };
/** Only the status is reported: an answer could repeat what was sent. */
async function server(path, init = {}) {
  const response = await fetch(`${url}${path}`, { ...init, headers: { ...serverHeaders, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
async function must(path, init = {}) {
  const answer = await server(path, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
}

async function makeAccount(name) {
  const email = `m12-${run}-${name}@scribe.test`;
  const password = randomBytes(24).toString('base64url');
  const made = await must('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { display_name: 'Acceptance' } }) });
  return { id: made.id, email, password };
}
async function signIn(who) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who.email, password: who.password }) });
  if (!response.ok) return { status: response.status, headers: null };
  const session = await response.json();
  return { status: 200, userId: session.user.id, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
/** Every file under a person's folder in one bucket, however deep. */
async function filesOf(bucket, userId) {
  const found = [];
  const folders = [userId];
  while (folders.length > 0) {
    const prefix = folders.pop();
    const listed = await must(`/storage/v1/object/list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix: `${prefix}/`, limit: 1000 }) });
    for (const entry of listed ?? []) (entry.id ? found : folders).push(`${prefix}/${entry.name}`);
  }
  return found;
}
async function removeAccount(who) {
  if (!who) return;
  for (const bucket of BUCKETS) {
    const paths = await filesOf(bucket, who.id).catch(() => []);
    if (paths.length > 0) await server(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }) });
  }
  await server(`/auth/v1/admin/users/${who.id}`, { method: 'DELETE' });
}

// ------------------------------------------------------------------ what the phone sends
const quietly = { Prefer: 'return=minimal' };
const counted = { Prefer: 'return=representation' };
async function rest(who, path, init = {}) {
  const response = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', ...init.headers } });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${response.status}`);
  return body;
}
/** A call the phone would send again after a dropped connection or a busy server. A refusal is an answer. */
async function fn(who, name, body, tries = 4) {
  let answer = { status: 0, body: {} };
  for (let attempt = 0; attempt < tries; attempt++) {
    answer = await fetch(`${url}/functions/v1/${name}`, { method: 'POST', headers: { ...who.headers, 'Content-Type': 'application/json', ...(region ? { 'x-region': region } : {}) }, body: JSON.stringify(body) })
      .then(async (response) => ({ status: response.status, body: await response.json().catch(() => ({})) }))
      .catch(() => ({ status: 0, body: {} }));
    if (answer.status !== 0 && answer.status < 500) return answer;
    await sleep(1500 * (attempt + 1));
  }
  return answer;
}
const capture = (who, body) => fn(who, 'capture', body);
async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 400 : 2500);
  }
}
const ITEM = 'id,status,error,rewriting,title,dek,article,raw_text,text_edited,context_note';
const itemOf = async (who, id) => (await rest(who, `items?select=${ITEM}&id=eq.${id}`))[0] ?? null;
const settled = (who, id) => until(() => itemOf(who, id), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);
const rewritten = (who, id) => until(() => itemOf(who, id), (row) => row?.rewriting === false, READY_MS);
/** The save's chunks, as Ask searches them. The person may read their own. */
const chunksOf = (who, id) => rest(who, `item_chunks?select=ord,content&item_id=eq.${id}&order=ord`);
const blocksOf = (item) => (Array.isArray(item?.article?.blocks) ? item.article.blocks : []);
const wordsOf = (item) => [item?.dek ?? '', ...blocksOf(item).map((block) => (typeof block?.text === 'string' ? block.text : ''))].join('\n');

/** One question in a conversation of its own, read the way the app reads the stream. Only the cards are kept. */
async function ask(who, text) {
  const result = { status: 0, items: [], finished: false, error: null };
  let response;
  try {
    response = await fetch(`${url}/functions/v1/chat`, {
      method: 'POST',
      headers: { ...who.headers, 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(region ? { 'x-region': region } : {}) },
      body: JSON.stringify({ action: 'send', conversation_id: randomUUID(), message: { id: randomUUID(), text }, chips: [], timezone }),
    });
  } catch {
    result.error = 'the request did not go through';
    return result;
  }
  result.status = response.status;
  if (!response.ok) {
    await response.body?.cancel();
    return result;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      let chunk;
      try {
        chunk = JSON.parse(payload);
      } catch {
        continue;
      }
      if (chunk.type === 'data-card') result.items.push(...(chunk.data.kind === 'near' ? chunk.data.rows.map((row) => row.item_id) : chunk.data.item_id ? [chunk.data.item_id] : []));
      if (chunk.type === 'finish') result.finished = true;
      if (chunk.type === 'error') result.error = 'the answer ended in an error';
    }
  }
  return result;
}

// Words no save and no model would come up with: only the edit can be what Ask finds.
const ODD = ['quokka', 'marmalade', 'zeppelin'];
const EDITED = `The ${ODD[0]} ${ODD[1]} ${ODD[2]} idea came up at the end and is the part worth keeping.`;
const QUESTION = `what did I note about the ${ODD[0]} ${ODD[1]} ${ODD[2]}?`;
const hasOdd = (text) => ODD.every((word) => String(text ?? '').toLowerCase().includes(word));

let ownerAccount = null;
let otherAccount = null;
const startedAt = Date.now();
try {
  ownerAccount = await makeAccount('owner');
  otherAccount = await makeAccount('other');
  const owner = await signIn(ownerAccount);
  const other = await signIn(otherAccount);
  if (!owner.headers || !other.headers) throw new Error(`sign-in failed with ${owner.headers ? other.status : owner.status}`);
  await rest(owner, 'areas', { method: 'POST', headers: quietly, body: JSON.stringify({ name: 'Notes', emoji: '📝', sort: 0, created_by: 'user' }) });
  await rest(other, 'areas', { method: 'POST', headers: quietly, body: JSON.stringify({ name: 'Notes', emoji: '📝', sort: 0, created_by: 'user' }) });

  // ---------------------------------------------------------------- a save to edit
  console.log('A save, and a question its words cannot answer yet');
  const id = randomUUID();
  const made = await capture(owner, {
    action: 'create',
    id,
    captured_at: new Date().toISOString(),
    timezone,
    type: 'note',
    text: 'Planning call with the allotment committee. We agreed to rebuild the two raised beds by the gate before spring, to order compost in bulk with the neighbours, and to move the water butt next to the shed so the hose reaches the far beds. Sam will price the timber this week.',
  });
  check(made.status === 200, `capture accepted the note (${made.status})`);
  const first = await settled(owner, id);
  check(first?.status === 'ready', `the save is ready (${first?.status ?? 'missing'})`);
  check(first?.text_edited === false, 'a new save is not marked as edited');
  const before = await ask(owner, QUESTION);
  check(before.status === 200 && before.finished, `Ask answered (${before.status})`);
  if (local) check(!before.items.includes(id), 'before the edit, Ask does not show the save for the new words');
  else note(`before the edit, the answer ${before.items.includes(id) ? 'showed' : 'did not show'} the save`);
  console.log('');

  // ---------------------------------------------------------------- edit a paragraph
  console.log('A paragraph is edited');
  const blocks = blocksOf(first);
  const at = blocks.findIndex((block) => block?.type === 'p');
  // Each part of an edit says what it was typed over (`was`), so the server can tell words that have moved.
  const was = at >= 0 ? blocks[at].text : (first?.dek ?? '');
  const part = (text, over) => (at >= 0 ? { blocks: [{ index: at, text, was: over }] } : { dek: { text, was: over } });
  const edits = part(EDITED, was);
  note(at >= 0 ? `the edit is to paragraph ${at + 1} of ${blocks.length} blocks` : 'the article has no paragraph, so the edit is to the summary line');
  const others = at >= 0 ? JSON.stringify(blocks.filter((_, index) => index !== at)) : null;
  const edited = await capture(owner, { action: 'edit', id, edits });
  check(edited.status === 200 && edited.body.status === 'saved', `capture stored the edit (${edited.status}, ${edited.body.status ?? edited.body.error ?? 'no status'})`);
  const stored = await itemOf(owner, id);
  check(stored?.text_edited === true, 'the save is marked as edited');
  check(at >= 0 ? blocksOf(stored)[at]?.text === EDITED : stored?.dek === EDITED, 'the new words are what the save holds');
  if (others !== null) check(JSON.stringify(blocksOf(stored).filter((_, index) => index !== at)) === others, 'the other blocks are as they were');
  check(stored?.raw_text === first?.raw_text, 'what was captured is not changed');
  const same = await capture(owner, { action: 'edit', id, edits: part(EDITED, EDITED) });
  check(same.status === 200 && same.body.status === 'unchanged', `the same words again change nothing (${same.status}, ${same.body.status ?? 'no status'})`);
  // The first edit sent again was typed over words that are no longer there: a second phone that had not caught up.
  const stale = await capture(owner, { action: 'edit', id, edits: part('Typed on a phone that had not caught up.', was) });
  check(stale.status === 409 && stale.body.error === 'changed', `an edit typed over words that have since changed is refused (${stale.status}, ${stale.body.error ?? 'no error'})`);
  const tooFar = await capture(owner, { action: 'edit', id, edits: { blocks: [{ index: 400, text: 'Not a block.', was: 'Not a block either.' }] } });
  check(tooFar.status === 409 && tooFar.body.error === 'changed', `an edit to a block that is not there is refused (${tooFar.status})`);
  const bare = await capture(owner, { action: 'edit', id, edits: { blocks: [{ index: Math.max(at, 0), text: 'No word of what it was typed over.' }] } });
  check(bare.status === 400, `an edit that does not say what it was typed over is refused (${bare.status})`);
  const afterRefusals = await itemOf(owner, id);
  check(wordsOf(afterRefusals) === wordsOf(stored) && afterRefusals?.text_edited === true, 'and none of the three changed the save');

  const indexed = await until(() => chunksOf(owner, id), (rows) => rows.some((row) => hasOdd(row.content)), READY_MS);
  check(indexed.some((row) => hasOdd(row.content)), `the edited words are chunked for search (${indexed.length} chunks)`);
  check(new Set(indexed.map((row) => row.ord)).size === indexed.length && indexed.some((row) => !hasOdd(row.content)), 'the captured words are still chunked beside them');
  const found = await ask(owner, QUESTION);
  check(found.status === 200 && found.items.includes(id), `Ask brings the save back for a question only the new words answer (${found.status}, ${found.items.length} cards)`);
  const stranger = await ask(other, QUESTION);
  check(stranger.status === 200 && !stranger.items.includes(id), 'another person asking the same gets nothing of it');
  console.log('');

  // ---------------------------------------------------------------- another person
  console.log('Another person can change none of it');
  const theirEdit = await capture(other, { action: 'edit', id, edits: { dek: { text: 'Changed by someone else.', was: stored?.dek ?? '' } } });
  check(theirEdit.status === 404, `their edit is refused as not found (${theirEdit.status})`);
  const theirRewrite = await capture(other, { action: 'rewrite_original', id });
  check(theirRewrite.status === 404, `their "Rewrite from the original" is refused as not found (${theirRewrite.status})`);
  const theirPatch = await rest(other, `items?id=eq.${id}`, { method: 'PATCH', headers: counted, body: JSON.stringify({ dek: 'Changed by someone else.', text_edited: false }) });
  check(Array.isArray(theirPatch) && theirPatch.length === 0, 'a write of theirs straight to the table reaches no row');
  const untouched = await itemOf(owner, id);
  check(untouched?.text_edited === true && wordsOf(untouched) === wordsOf(stored), 'the save is as its owner left it');

  const goalIds = [randomUUID(), randomUUID(), randomUUID()];
  await rest(owner, 'goals', { method: 'POST', headers: quietly, body: JSON.stringify(goalIds.map((goalId, sort) => ({ id: goalId, user_id: owner.userId, emoji: '🎯', text: `Acceptance goal ${sort + 1}`, sort }))) });
  const factId = randomUUID();
  await rest(owner, 'memory_facts', { method: 'POST', headers: quietly, body: JSON.stringify({ id: factId, user_id: owner.userId, emoji: '🌱', text: 'Acceptance fact' }) });
  const theirOrder = await rest(other, `goals?id=eq.${goalIds[0]}`, { method: 'PATCH', headers: counted, body: JSON.stringify({ sort: 9, emoji: '💥' }) });
  check(Array.isArray(theirOrder) && theirOrder.length === 0, 'they cannot move a goal or change its emoji');
  const theirFact = await rest(other, `memory_facts?id=eq.${factId}`, { method: 'PATCH', headers: counted, body: JSON.stringify({ emoji: '💥' }) });
  check(Array.isArray(theirFact) && theirFact.length === 0, 'they cannot change a fact’s emoji');
  console.log('');

  // ---------------------------------------------------------------- goals in the person's order, emoji
  console.log('Goals in the order they are dragged into');
  // The last goal dragged to the top: the app writes the place of every goal that moved (moveGoal in src/lib/memory.ts).
  const order = [goalIds[2], goalIds[0], goalIds[1]];
  for (const [sort, goalId] of order.entries()) await rest(owner, `goals?id=eq.${goalId}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ sort }) });
  const goals = await rest(owner, 'goals?select=id,emoji,sort&order=sort.asc,created_at.asc');
  check(JSON.stringify(goals.map((goal) => goal.id)) === JSON.stringify(order), 'the goals come back in the new order');
  check(goals.every((goal) => goal.emoji === '🎯'), 'and with the emoji they had');
  await rest(owner, `goals?id=eq.${goalIds[0]}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ emoji: '🌙' }) });
  await rest(owner, `memory_facts?id=eq.${factId}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ emoji: '🌙' }) });
  const [goalNow] = await rest(owner, `goals?select=emoji&id=eq.${goalIds[0]}`);
  const [factNow] = await rest(owner, `memory_facts?select=emoji&id=eq.${factId}`);
  check(goalNow?.emoji === '🌙' && factNow?.emoji === '🌙', 'the person changes the emoji of a goal and of a fact');
  console.log('');

  // ---------------------------------------------------------------- a rewrite keeps the edit
  console.log('A changed context note rewrites the save, and the edit is kept');
  const context = 'For the committee meeting in March.';
  const asked = await capture(owner, { action: 'rewrite', id, note: context });
  check(asked.status === 200, `capture accepted the rewrite (${asked.status})`);
  const busy = await capture(owner, { action: 'edit', id, edits: { dek: { text: 'Changed while it is being rewritten.', was: stored?.dek ?? '' } } });
  if (busy.status === 409 && busy.body.error === 'busy') check(true, 'an edit while the save is being rewritten is refused, so it cannot be lost');
  else note(`the rewrite had finished before an edit could meet it (${busy.status})`);
  const kept = await rewritten(owner, id);
  check(kept?.rewriting === false && kept?.status === 'ready', 'the rewrite finished');
  check(kept?.context_note === context, 'the note is kept');
  if (busy.status === 409 && busy.body.error === 'busy') {
    check(kept?.text_edited === true && (at >= 0 ? blocksOf(kept).some((block) => block?.text === EDITED) : kept?.dek === EDITED), 'the edited words are still in the save');
    check(wordsOf(kept) === wordsOf(stored), 'the summary line and the article are the ones the person left');
  } else {
    check(kept?.text_edited === true && hasOdd(wordsOf(kept)), 'the edited words are still in the save');
  }
  const afterRewrite = await until(() => chunksOf(owner, id), (rows) => rows.some((row) => hasOdd(row.content)), READY_MS);
  check(afterRewrite.some((row) => hasOdd(row.content)), 'and still chunked for search');
  const foundAgain = await ask(owner, QUESTION);
  check(foundAgain.items.includes(id), 'Ask still brings the save back');
  console.log('');

  // ---------------------------------------------------------------- rewrite from the original
  console.log('"Rewrite from the original" puts Scribe’s words back');
  const original = await capture(owner, { action: 'rewrite_original', id });
  check(original.status === 200 && original.body.status === 'rewriting', `capture accepted it (${original.status}, ${original.body.status ?? original.body.error ?? 'no status'})`);
  const twice = await capture(owner, { action: 'rewrite_original', id });
  check(twice.status === 200, `asking twice is harmless (${twice.status})`);
  // The mark comes off in the write that stores the new article, not before: a run that fails leaves the save as it was.
  const during = await itemOf(owner, id);
  if (during?.rewriting === true) check(during.text_edited === true, 'while it is being rewritten the save is still marked as edited');
  else note('the rewrite had finished before the save could be read');
  const plain = await rewritten(owner, id);
  check(plain?.rewriting === false && plain?.status === 'ready', 'the rewrite finished');
  check(plain?.text_edited === false, 'the save is no longer marked as edited');
  check(!hasOdd(wordsOf(plain)), 'the edited words are gone from the summary line and the article');
  check(blocksOf(plain).length > 0 || Boolean(plain?.dek), 'and Scribe’s own words are there');
  check(plain?.context_note === context, 'the context note is still the person’s');
  const cleared = await until(() => chunksOf(owner, id), (rows) => rows.length > 0 && !rows.some((row) => hasOdd(row.content)), READY_MS);
  check(cleared.length > 0 && !cleared.some((row) => hasOdd(row.content)), `the edited words are gone from search (${cleared.length} chunks)`);
  const gone = await ask(owner, QUESTION);
  if (local) check(gone.status === 200 && !gone.items.includes(id), 'Ask no longer shows the save for those words');
  else note(`after the rewrite, the answer ${gone.items.includes(id) ? 'showed' : 'did not show'} the save`);
  console.log('');
} finally {
  // Leave the project as it was found.
  await removeAccount(ownerAccount).catch(() => {});
  await removeAccount(otherAccount).catch(() => {});
}

console.log(`Took ${Math.round((Date.now() - startedAt) / 1000)} s.`);
if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M12 acceptance checks.');
