// M16 checks that need the server: another app reads a person's Scribe library through the `mcp`
// function, signed in through Supabase Auth's OAuth server, and can do nothing else.
//
// The run plays three parts. The person, with the app's own session. The page where they approve
// an app (connect/oauth/consent/connect-logic.js, the same file the browser runs, here with Node's
// fetch). And the connected app: first an honest one, then one that tries every other door with
// the token it was given.
//
//   * discovery: no token is answered 401 with where to sign in; apps cannot register themselves;
//   * an app is approved on the page and gets a token, with PKCE; an address the app did not
//     register, a wrong verifier and a code used twice are refused;
//   * the four tools answer with the person's own saves, Areas and reminders, in both protocol
//     eras, and never with another person's, a file path or coordinates;
//   * the app's token changes nothing through the Data API, reads there the rows the tools show
//     and no others (no deleted save, no profile), sees no table the tools do not read, reaches
//     no file, and is refused by `chat`, `capture`, `account` and Auth's own routes;
//   * what M11, M12 and M13 added: a save made of several is read as one, with its pages by name
//     and note and never a page by itself; an edited save is read and found by the words the
//     person left; a place merged over several saves is read only through a save the app may
//     read, and not at all once the person took it off the map; `capture` refuses the app the
//     actions those milestones added;
//   * what M14 and M15 added: a recording with a photo and its slides attached is read with what
//     was attached by label, second and note, and never the photo, the deck or their files; a
//     save sent to join another is not an app's before the add or after it; a picture the share
//     card saved is not an app's while it waits for its file, and is once it is read; `capture`
//     refuses the app every action and field M14 and M15 added, also beside a valid card token;
//   * the day's 300 calls: the 300th is answered, the next is refused, and the app cannot move
//     the counter;
//   * removing the app on the page stops it at the next request, its refresh token is dead, and
//     the token it still holds reads nothing at the Data API;
//   * an app's session is an app's also when its token lacks the `client_id` claim (local stack
//     only: the run signs such a token itself, with the local stack's own secret);
//   * when the person signs out everywhere, the app's token reads nothing, and their own does.
//
//   node scripts/acceptance-m16.mjs --local     the local stack, the stand-in model
//   node scripts/acceptance-m16.mjs             the hosted project, real embeddings
//
// The local run needs the functions and the worker (`npm run functions:local`, `npm run worker:local`),
// and Auth's OAuth server on (supabase/config.jsonc turns it on). The hosted run needs what
// docs/verify/m16.md lists under "To deploy when Perce says so".
// Each run makes two accounts (`m16-<run>-reader@scribe.test`, `…-other@…`) and one registered
// app of its own, with passwords made here and kept in memory only, and removes all three when
// it ends. The project's secret key is read from the Supabase CLI in memory and is never printed
// or stored. No token and nothing a tool answered is printed.
// What only a browser can show (the page drawn, its headers) and what only a real client can show
// (Claude connecting) are items in docs/verify/m16.md.
import { Buffer } from 'node:buffer';
import { execFile, execFileSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createConnect, readRequest } from '../connect/oauth/consent/connect-logic.js';
import { audioPath, BUCKET_AUDIO, SEGMENT_MIME } from '../supabase/functions/_shared/shared/recording.ts';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const local = process.argv.includes('--local');
const PROJECT_REF = 'thasvikhncxkztmxtqgd';
/** CALLS_PER_DAY in supabase/functions/mcp/handler.ts. Written again here because that file needs Deno. */
const CALLS_PER_DAY = 300;
const READY_MS = local ? 60_000 : 3 * 60_000;
/** Where the made-up app asks to be sent back to. Nothing listens there, and nothing is ever sent there. */
const REDIRECT = 'http://127.0.0.1:53682/callback';
const TOOLS = ['get_item', 'list_areas', 'list_reminders', 'search_saves'];
/** Every table in `public` no tool reads. All are closed to a connected app. */
const CLOSED = ['profiles', 'conversations', 'messages', 'memory_facts', 'goals', 'item_goals', 'corrections', 'devices', 'job_log', 'usage_daily', 'recording_segments', 'recording_notes', 'item_relations', 'reminder_areas'];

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
url = url.replace(/\/+$/, '');
const MCP = `${url}/functions/v1/mcp`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failures = [];
const check = (ok, label) => {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
  if (!ok) failures.push(label);
};
const note = (label) => console.log(`  note ${label}`);
const seconds = (ms) => `${Math.round(ms / 1000)} s`;
const run = Date.now().toString(36);
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const region = local ? null : (process.env.SCRIBE_FN_REGION ?? 'us-east-2');
const claimsOf = (token) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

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
const quietly = { Prefer: 'return=minimal' };
const back = { Prefer: 'return=representation' };

async function makeAccount(name) {
  const email = `m16-${run}-${name}@scribe.test`;
  const password = randomBytes(24).toString('base64url');
  const made = await must('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { display_name: 'Acceptance' } }) });
  return { id: made.id, email, password };
}
async function removeAccount(who) {
  if (!who) return;
  const listed = await server('/storage/v1/object/list/originals', { method: 'POST', body: JSON.stringify({ prefix: `${who.id}/m16/`, limit: 100 }) });
  const paths = (Array.isArray(listed.body) ? listed.body : []).map((entry) => `${who.id}/m16/${entry.name}`);
  if (paths.length > 0) await server('/storage/v1/object/originals', { method: 'DELETE', body: JSON.stringify({ prefixes: paths }) });
  await server(`/auth/v1/admin/users/${who.id}`, { method: 'DELETE' });
}
const usageOf = async (userId) => await must(`/rest/v1/usage_daily?select=day,mcp_calls,captures&user_id=eq.${userId}&order=day.desc`);
const callsOf = async (userId) => (await usageOf(userId)).reduce((sum, row) => sum + row.mcp_calls, 0);

// ------------------------------------------------------------------ what the phone sends
async function signIn(who) {
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who.email, password: who.password }) });
  if (!response.ok) throw new Error(`sign-in failed with ${response.status}`);
  const session = await response.json();
  return { userId: session.user.id, token: session.access_token, headers: { apikey: key, Authorization: `Bearer ${session.access_token}` } };
}
/** A request to the Data API, to storage or to Auth with whichever token `who` holds. A refusal is an answer. */
async function ask(who, path, init = {}) {
  const response = await fetch(`${url}${path}`, { ...init, headers: { ...who.headers, ...(typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...init.headers } });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}
async function rest(who, path, init = {}) {
  const answer = await ask(who, `/rest/v1/${path}`, init);
  if (!answer.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]} failed with ${answer.status}`);
  return answer.body;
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
const captureNote = (who, id, text) => fn(who, 'capture', { action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'note', text });
async function until(read, done, budget) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (done(value) || Date.now() - started > budget) return value;
    await sleep(local ? 500 : 3000);
  }
}
const itemOf = async (who, id) => (await rest(who, `items?select=id,status,error,title&id=eq.${id}`))[0] ?? null;
const settled = (who, id) => until(() => itemOf(who, id), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);

// ------------------------------------------------------------------ what a connected app sends
let nextId = 0;
/**
 * One message to the `mcp` function, as a client of either protocol era sends it: no project key,
 * the token in the Authorization header and nowhere else.
 */
async function mcp(token, method, params, { era = '2025', headers = {}, raw } = {}) {
  const id = ++nextId;
  const modern = era === '2026';
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
  const body = raw ?? JSON.stringify(modern ? { jsonrpc: '2.0', id, method, params: { ...params, _meta: meta } } : { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
  const response = await fetch(MCP, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(method === 'initialize' ? {} : { 'MCP-Protocol-Version': modern ? '2026-07-28' : '2025-06-18' }),
      ...(modern ? { 'Mcp-Method': method, ...(method === 'tools/call' ? { 'Mcp-Name': String(params?.name) } : {}) } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body,
  });
  const text = await response.text();
  let message = null;
  try {
    if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
      const data = text.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter(Boolean);
      message = JSON.parse(data[data.length - 1] ?? 'null');
    } else {
      message = JSON.parse(text);
    }
  } catch {
    // Not a message: the status says enough.
  }
  return { status: response.status, headers: response.headers, message, text };
}
/** One tool call: what it answered as an object, and whether it was an error. */
async function tool(token, name, args, era = '2025') {
  const answer = await mcp(token, 'tools/call', { name, arguments: args }, { era });
  const result = answer.message?.result;
  const said = result?.content?.[0]?.text ?? '';
  let data = {};
  try {
    data = JSON.parse(said);
  } catch {
    // An error is a sentence, not an object.
  }
  return { status: answer.status, isError: result?.isError === true, rpcError: answer.message?.error ?? null, data, said, text: answer.text };
}

/** The first leg an app makes: Auth sends the browser on to the page with the id of the request. */
async function authorize(clientId, redirectUri, withKey = true, more = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(12).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: MCP, ...more });
  const response = await fetch(`${url}/auth/v1/oauth/authorize?${query}`, { redirect: 'manual', headers: withKey ? { apikey: key } : {} });
  await response.body?.cancel();
  return { status: response.status, location: response.headers.get('location'), verifier, state };
}
async function exchange(fields, withKey = true) {
  const response = await fetch(`${url}/auth/v1/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(withKey ? { apikey: key } : {}) }, body: new URLSearchParams(fields) });
  const body = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, body };
}

// A one-pixel PNG: enough to be a file.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const LAT = 13.7563;
const LNG = 100.5018;

// M14 and M15: a picture as the share card makes it (also used here as a photo the app attaches), the
// fixture deck M14's stand-in lecture is about, and a minute of audio.
const JPEG = readFileSync(root + 'fixtures/m15/shared.jpg');
const JPEG_THUMB = readFileSync(root + 'fixtures/m15/shared-thumb.jpg');
const JPEG_TRIAGE = readFileSync(root + 'fixtures/m15/shared-triage.jpg').toString('base64');
const SLIDES = readFileSync(root + 'fixtures/m14/table-of-answers-slides.pdf');
const CLIP = readFileSync(root + 'fixtures/m6/segment.m4a');
/** A JPEG's size, from its own header. */
function jpegSize(bytes) {
  for (let at = 2; at < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
  }
  throw new Error('fixtures/m15/shared.jpg is not a JPEG this script can read');
}
const JPEG_SIZE = jpegSize(JPEG);
/** Files this run puts in storage outside `<user>/m16/`, removed when it ends: bucket, then paths. */
const stored = { originals: [], derived: [], [BUCKET_AUDIO]: [] };
async function put(who, bucket, path, bytes, type) {
  const response = await fetch(`${url}/storage/v1/object/${bucket}/${path}`, { method: 'POST', headers: { ...who.headers, 'Content-Type': type, 'x-upsert': 'true' }, body: bytes });
  await response.arrayBuffer().catch(() => null);
  if (!response.ok) throw new Error(`upload to ${bucket} failed with ${response.status}`);
  stored[bucket].push(path);
}
/** The phone asks again while a save is being written (`busy`): so does this. */
async function patiently(who, body) {
  const started = Date.now();
  for (;;) {
    const answer = await fn(who, 'capture', body);
    if (!(answer.status === 409 && answer.body.error === 'busy') || Date.now() - started > READY_MS) return answer;
    await sleep(local ? 400 : 4000);
  }
}

let reader = null;
let other = null;
let client = null;
const startedAt = Date.now();
try {
  reader = await makeAccount('reader');
  other = await makeAccount('other');
  const me = await signIn(reader);
  const them = await signIn(other);
  console.log(`Two accounts made for this run. ${local ? 'Local stack, stand-in model.' : 'Hosted project, real embeddings.'}\n`);

  // ---------------------------------------------------------------- 0. a library each
  console.log('0. A library each');
  const [fun, school] = await rest(me, 'areas', { method: 'POST', headers: back, body: JSON.stringify([{ name: 'Fun', emoji: '🎈', sort: 0, created_by: 'user' }, { name: 'School', emoji: '🎓', sort: 1, created_by: 'user' }]) });
  const [theirArea] = await rest(them, 'areas', { method: 'POST', headers: back, body: JSON.stringify({ name: 'Boats', emoji: '🛶', sort: 0, created_by: 'user' }) });
  const mine = randomUUID();
  const theirs = randomUUID();
  const [mineAnswer, theirsAnswer] = await Promise.all([
    captureNote(me, mine, 'The spare key is with the neighbours at number 12, and the lighthouse tour leaves from the harbour at nine.'),
    captureNote(them, theirs, 'The kayak paddles are in the blue shed behind the boathouse.'),
  ]);
  check(mineAnswer.status === 200 && theirsAnswer.status === 200, `each person saves a note (${mineAnswer.status}, ${theirsAnswer.status})`);
  const [mineReady, theirsReady] = await Promise.all([settled(me, mine), settled(them, theirs)]);
  check(mineReady?.status === 'ready' && theirsReady?.status === 'ready', `and both are read (${mineReady?.status}, ${theirsReady?.status})`);
  // What a save can carry that must never leave: a file, and where a place is.
  const filePath = `${reader.id}/m16/original.png`;
  const upload = await fetch(`${url}/storage/v1/object/originals/${filePath}`, { method: 'POST', headers: { ...serverHeaders, 'Content-Type': 'image/png', 'x-upsert': 'true' }, body: PNG });
  await upload.body?.cancel();
  if (!upload.ok) throw new Error(`upload failed with ${upload.status}`);
  await must(`/rest/v1/items?id=eq.${mine}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ original_path: filePath, thumb_path: filePath }) });
  await must('/rest/v1/places', { method: 'POST', headers: quietly, body: JSON.stringify({ item_id: mine, user_id: reader.id, name: 'Harbour Diner', neighborhood: 'Old Town', lat: LAT, lng: LNG, geocode_status: 'found' }) });
  const [reminder] = await rest(me, 'reminders', { method: 'POST', headers: back, body: JSON.stringify({ title: 'Renew the library card', due_date: '2030-01-15', repeat_rule: 'FREQ=DAILY' }) });
  const [theirReminder] = await rest(them, 'reminders', { method: 'POST', headers: back, body: JSON.stringify({ title: 'Call the kayak shop', due_date: '2030-01-16' }) });
  // What the tools never show, and the Data API must not show an app either: a save the person deleted, one that
  // failed, one folded into a guide, a reminder that is done, an Area that is deleted.
  const binned = randomUUID();
  const failed = randomUUID();
  const hidden = randomUUID();
  const gone = new Date().toISOString();
  await must('/rest/v1/items', {
    method: 'POST',
    headers: quietly,
    body: JSON.stringify([
      { id: binned, user_id: reader.id, type: 'note', status: 'ready', title: 'Deleted note', raw_text: 'The safe code was 4417.', deleted_at: gone, hidden_in_areas: false },
      { id: failed, user_id: reader.id, type: 'note', status: 'failed', title: 'Failed note', raw_text: 'Never became ready.', deleted_at: null, hidden_in_areas: false },
      { id: hidden, user_id: reader.id, type: 'note', status: 'ready', title: 'Source of a guide', raw_text: 'Folded into a guide.', deleted_at: null, hidden_in_areas: true },
    ]),
  });
  await must('/rest/v1/item_chunks', { method: 'POST', headers: quietly, body: JSON.stringify({ item_id: binned, user_id: reader.id, ord: 0, content: 'The safe code was 4417.' }) });
  await must('/rest/v1/places', { method: 'POST', headers: quietly, body: JSON.stringify({ item_id: binned, user_id: reader.id, ord: 0, name: 'Hidden Cove', lat: LAT + 0.001, lng: LNG, geocode_status: 'found' }) });
  await must('/rest/v1/reminders', { method: 'POST', headers: quietly, body: JSON.stringify({ user_id: reader.id, title: 'An errand long done', due_date: '2030-01-10', status: 'done' }) });
  await must('/rest/v1/areas', { method: 'POST', headers: quietly, body: JSON.stringify({ user_id: reader.id, name: 'Old Area', emoji: '🗑️', sort: 5, created_by: 'user', deleted_at: gone }) });
  // Rows in tables no tool reads, so that "the app sees none" means something below.
  await rest(me, 'memory_facts', { method: 'POST', headers: quietly, body: JSON.stringify({ text: 'Prefers the window seat.' }) });
  await rest(me, 'devices', { method: 'POST', headers: quietly, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(randomBytes(32)).digest('hex') }) });

  // ---------------------------------------------------------------- 1. discovery
  console.log('\n1. What an app is told before it has a token');
  const bare = await mcp(null, 'tools/list');
  const challenge = bare.headers.get('www-authenticate') ?? '';
  const metadataUrl = challenge.match(/resource_metadata="([^"]+)"/)?.[1] ?? '';
  check(bare.status === 401 && challenge.startsWith('Bearer ') && metadataUrl === `${MCP}/.well-known/oauth-protected-resource`, `no token is answered 401 with where to look (${bare.status})`);
  const metadata = metadataUrl ? await fetch(metadataUrl).then((response) => response.json().catch(() => null)) : null;
  check(/scope="email"/.test(challenge) && JSON.stringify(metadata?.scopes_supported) === '["email"]', 'and names the one scope there is to ask for');
  check(metadata?.resource === MCP && Array.isArray(metadata?.authorization_servers) && metadata.authorization_servers.length === 1 && metadata.authorization_servers[0] === `${url}/auth/v1`, 'the metadata names this function and this project’s Auth, and nothing else');
  const authMetadata = await fetch(`${url}/auth/v1/.well-known/oauth-authorization-server`, { headers: { apikey: key } }).then((response) => response.json().catch(() => null));
  check(
    typeof authMetadata?.authorization_endpoint === 'string' && typeof authMetadata?.token_endpoint === 'string' && (authMetadata?.code_challenge_methods_supported ?? []).includes('S256'),
    'Auth publishes where to sign in and that it takes PKCE with S256',
  );
  const registering = await fetch(`${url}/auth/v1/oauth/clients/register`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Uninvited', redirect_uris: ['https://uninvited.example/callback'] }) });
  await registering.body?.cancel();
  check(!registering.ok && registering.status >= 400 && registering.status < 500, `an app cannot register itself (${registering.status})`);
  if (authMetadata?.registration_endpoint) note('Auth’s metadata still names a registration endpoint; it refuses, as the line above shows');
  const junk = await mcp('not-a-token', 'tools/list');
  check(junk.status === 401 && (junk.headers.get('www-authenticate') ?? '').includes('invalid_token'), `a token that is not one is refused (${junk.status})`);
  const session = await mcp(me.token, 'tools/list');
  check(session.status === 401, `the Scribe app’s own session is refused here (${session.status})`);
  const viaGet = await fetch(MCP, { headers: { Accept: 'text/event-stream' } });
  await viaGet.body?.cancel();
  check(viaGet.status === 405, `GET is refused: there is no stream to listen on (${viaGet.status})`);
  const fromPage = await mcp(null, 'tools/list', undefined, { headers: { Origin: 'https://example.com' } });
  check(fromPage.status === 403, `a request from a web page is refused (${fromPage.status})`);
  const preflight = await fetch(MCP, { method: 'OPTIONS', headers: { Origin: 'https://example.com', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
  await preflight.body?.cancel();
  // The local gateway answers a preflight by itself, for every function. The function tests show that `mcp` adds no such header; the refusal above is what stops a page.
  const letIn = preflight.headers.get('access-control-allow-origin');
  if (local && letIn) note(`the local gateway answers a preflight by itself (allow-origin ${letIn}); the request that follows is refused all the same`);
  else check(!letIn, `a preflight is told nothing that lets a page in (${preflight.status})`);

  // ---------------------------------------------------------------- 2. connecting an app
  console.log('\n2. The person connects an app on the page');
  client = await must('/auth/v1/admin/oauth/clients', { method: 'POST', body: JSON.stringify({ client_name: `Acceptance ${run}`, redirect_uris: [REDIRECT], client_type: 'public', token_endpoint_auth_method: 'none' }) });
  const clientId = client.client_id;
  if (typeof clientId !== 'string') throw new Error('Auth did not register the app: is its OAuth server on?');
  const stranger = await authorize(clientId, 'https://uninvited.example/callback');
  check(stranger.status >= 400 && !(stranger.location ?? '').includes('uninvited.example'), `an address the app did not register is refused, and nobody is sent there (${stranger.status})`);
  const unknown = await authorize(randomUUID(), REDIRECT);
  check(unknown.status >= 400 || !(unknown.location ?? '').includes('authorization_id'), `an app nobody registered is refused (${unknown.status})`);

  const plain = await fetch(`${url}/auth/v1/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'no-pkce' })}`, { redirect: 'manual', headers: { apikey: key } });
  await plain.body?.cancel();
  check(!(plain.headers.get('location') ?? '').includes('authorization_id'), `a request without PKCE is not taken (${plain.status})`);
  // Auth's own choice, written down: it takes the weaker `plain` method as well as S256. The page cannot see which was used.
  const weak = await fetch(`${url}/auth/v1/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, state: 'plain-pkce', code_challenge: randomBytes(32).toString('base64url'), code_challenge_method: 'plain' })}`, { redirect: 'manual', headers: { apikey: key } });
  await weak.body?.cancel();
  if ((weak.headers.get('location') ?? '').includes('authorization_id')) note(`known limit: Auth takes code_challenge_method=plain as well as S256 (${weak.status}); an app that uses it still needs its own verifier to get a token`);
  else check(true, `Auth refuses code_challenge_method=plain (${weak.status})`);
  const first = await authorize(clientId, REDIRECT, false);
  const landing = first.location ? new URL(first.location) : null;
  check((first.status === 302 || first.status === 303) && landing?.pathname === '/oauth/consent', `Auth sends the browser to the page, with no project key asked of it (${first.status}${landing ? `, ${landing.origin}${landing.pathname}` : ''})`);
  const request = readRequest(landing?.search ?? '');
  check(request.view === 'consent', 'the page reads the request from its address');
  if (request.view !== 'consent') throw new Error('no request to approve');
  const page = createConnect({ supabaseUrl: url, publishableKey: key, fetch });

  const wrong = await page.signIn(reader.email, `${reader.password}x`);
  check(!wrong.ok && wrong.reason === 'wrong', 'a wrong password is told as that');
  const signedIn = await page.signIn(reader.email, reader.password);
  check(signedIn.ok === true, 'the person signs in on the page');
  if (!signedIn.ok) throw new Error('the page could not sign in');
  const shownRequest = await page.authorization(request.authorizationId, signedIn.accessToken);
  check(
    shownRequest.ok && shownRequest.model.kind === 'ask' && shownRequest.model.appName === `Acceptance ${run}` && shownRequest.model.returnsTo === 'this computer (127.0.0.1:53682)' && shownRequest.model.email === reader.email,
    'it shows the app’s name, where the person is sent back to, and whose account is signed in',
  );
  if (!shownRequest.ok || shownRequest.model.kind !== 'ask') throw new Error('the page could not show the request');
  const approved = await page.decide(request.authorizationId, signedIn.accessToken, 'approve', shownRequest.model.redirectUri);
  const returned = approved.ok ? new URL(approved.url) : null;
  check(approved.ok && `${returned.origin}${returned.pathname}` === REDIRECT && returned.searchParams.get('state') === first.state && Boolean(returned.searchParams.get('code')), 'Allow sends the browser back to the app’s own address with a code and the app’s state');
  if (!returned) throw new Error('no code to exchange');
  // The page ends its session before the browser leaves. The app's access must not hang on it.
  await page.signOut(signedIn.accessToken);
  const pageSessionAfter = await ask({ headers: { apikey: key, Authorization: `Bearer ${signedIn.accessToken}` } }, '/auth/v1/user/oauth/grants');
  check(!pageSessionAfter.ok, `the page’s session is ended before the browser leaves (${pageSessionAfter.status})`);

  const code = returned.searchParams.get('code');
  const noVerifier = await exchange({ grant_type: 'authorization_code', code, client_id: clientId, redirect_uri: REDIRECT, code_verifier: randomBytes(32).toString('base64url'), resource: MCP });
  check(!noVerifier.ok, `the code is worth nothing without the app’s own PKCE verifier (${noVerifier.status})`);
  // A second request, now that the person has approved this app once.
  const second = await authorize(clientId, REDIRECT);
  const secondRequest = readRequest(second.location ? new URL(second.location).search : '');
  const againIn = await page.signIn(reader.email, reader.password);
  const secondShown = secondRequest.view === 'consent' && againIn.ok ? await page.authorization(secondRequest.authorizationId, againIn.accessToken) : null;
  let granted = null;
  let usedCode = null;
  if (secondShown?.ok && secondShown.model.kind === 'again') {
    const direct = new URL(secondShown.model.url);
    check(secondShown.model.returnsTo === 'this computer (127.0.0.1:53682)', 'for an app the person allowed before, the page says so and where it leads, and waits for Continue');
    check(`${direct.origin}${direct.pathname}` === REDIRECT && direct.searchParams.get('state') === second.state, 'Continue leads to the same address as the first time');
    usedCode = direct.searchParams.get('code');
    granted = await exchange({ grant_type: 'authorization_code', code: usedCode, client_id: clientId, redirect_uri: REDIRECT, code_verifier: second.verifier, resource: MCP }, false);
  } else if (secondShown?.ok && secondShown.model.kind === 'ask') {
    note('Auth asks again for an app approved before; the page shows the question again');
    const again = await page.decide(secondRequest.authorizationId, againIn.accessToken, 'approve', secondShown.model.redirectUri);
    check(again.ok === true, 'and Allow works a second time');
    usedCode = again.ok ? new URL(again.url).searchParams.get('code') : null;
    if (usedCode) granted = await exchange({ grant_type: 'authorization_code', code: usedCode, client_id: clientId, redirect_uri: REDIRECT, code_verifier: second.verifier, resource: MCP }, false);
  } else {
    check(false, 'a second request for the same app can be shown');
  }
  if (againIn.ok) await page.signOut(againIn.accessToken);
  check(granted?.ok === true && typeof granted.body?.access_token === 'string' && typeof granted.body?.refresh_token === 'string', `the app exchanges its code for a token, with its verifier and no project key, after the page signed out (${granted?.status ?? 'no answer'})`);
  if (!granted?.ok) throw new Error('the app got no token');
  let appToken = granted.body.access_token;
  const appClaims = claimsOf(appToken);
  check(appClaims.client_id === clientId && appClaims.sub === reader.id && appClaims.role === 'authenticated', 'the token is the person’s, marked with the app’s id');
  const replay = await exchange({ grant_type: 'authorization_code', code: usedCode, client_id: clientId, redirect_uri: REDIRECT, code_verifier: second.verifier, resource: MCP });
  check(!replay.ok, `a code cannot be used twice (${replay.status})`);

  // A request the person turns down.
  const third = await authorize(clientId, REDIRECT);
  const thirdRequest = readRequest(third.location ? new URL(third.location).search : '');
  const otherIn = await page.signIn(other.email, other.password);
  const thirdShown = thirdRequest.view === 'consent' && otherIn.ok ? await page.authorization(thirdRequest.authorizationId, otherIn.accessToken) : null;
  check(thirdShown?.ok === true && thirdShown.model.kind === 'ask' && thirdShown.model.email === other.email, 'another person is asked for themself: one person’s approval is not another’s');
  if (thirdShown?.ok && thirdShown.model.kind === 'ask') {
    const denied = await page.decide(thirdRequest.authorizationId, otherIn.accessToken, 'deny', thirdShown.model.redirectUri);
    const deniedUrl = denied.ok ? new URL(denied.url) : null;
    check(denied.ok && deniedUrl.searchParams.get('code') === null && deniedUrl.searchParams.get('error') === 'access_denied', 'Don’t allow sends the browser back with no code');
    const afterDeny = await page.apps(otherIn.accessToken);
    check(afterDeny.ok && afterDeny.apps.length === 0, 'and that person has no connected app');
  }
  // A request that asks for more than reading the library: the page shows no Allow, and can only say no.
  const greedy = await authorize(clientId, REDIRECT, true, { scope: 'openid email profile phone' });
  const greedyRequest = readRequest(greedy.location ? new URL(greedy.location).search : '');
  const greedyShown = greedyRequest.view === 'consent' && otherIn.ok ? await page.authorization(greedyRequest.authorizationId, otherIn.accessToken) : null;
  check(greedyShown?.ok === true && greedyShown.model.kind === 'refuse' && greedyShown.model.asked === 'a sign-in token, your name and picture, your phone number', `a request for the person’s name, phone number and a sign-in token is not put to them as a question (${greedyShown?.ok ? greedyShown.model.kind : (greedyShown?.reason ?? greedy.status)})`);
  if (greedyShown?.ok && greedyShown.model.kind === 'refuse') {
    const turned = await page.decide(greedyRequest.authorizationId, otherIn.accessToken, 'deny', greedyShown.model.redirectUri);
    const turnedUrl = turned.ok ? new URL(turned.url) : null;
    check(turned.ok && turnedUrl.searchParams.get('code') === null && turnedUrl.searchParams.get('error') === 'access_denied', 'the app is told no, with no code');
    const afterGreedy = await page.apps(otherIn.accessToken);
    check(afterGreedy.ok && afterGreedy.apps.length === 0, 'and nothing was allowed');
  }
  // A request that asks to stay connected (`offline_access`, as Claude Code does): allowed since
  // 1 Jan 2027. The page says so, sends Auth only the person's choice, and Auth approves the
  // request's own scopes; the app gets its tokens. Then the person removes it again.
  const staying = await authorize(clientId, REDIRECT, true, { scope: 'email offline_access' });
  const stayingRequest = readRequest(staying.location ? new URL(staying.location).search : '');
  const stayingShown = stayingRequest.view === 'consent' && otherIn.ok ? await page.authorization(stayingRequest.authorizationId, otherIn.accessToken) : null;
  check(stayingShown?.ok === true && stayingShown.model.kind === 'ask' && stayingShown.model.staysConnected === true, `a request to stay connected is put to the person, and says so (${stayingShown?.ok ? stayingShown.model.kind : (stayingShown?.reason ?? staying.status)})`);
  if (stayingShown?.ok && stayingShown.model.kind === 'ask') {
    const kept = await page.decide(stayingRequest.authorizationId, otherIn.accessToken, 'approve', stayingShown.model.redirectUri);
    const keptCode = kept.ok ? new URL(kept.url).searchParams.get('code') : null;
    const keptTokens = keptCode ? await exchange({ grant_type: 'authorization_code', code: keptCode, client_id: clientId, redirect_uri: REDIRECT, code_verifier: staying.verifier, resource: MCP }, false) : null;
    check(keptTokens?.ok === true && typeof keptTokens.body?.access_token === 'string' && typeof keptTokens.body?.refresh_token === 'string', `Allow gives the app a code, and the code an access and a refresh token (${keptTokens?.status ?? (kept.ok ? 'no code' : kept.reason)})`);
    const afterStaying = await page.apps(otherIn.accessToken);
    const listed = afterStaying.ok ? afterStaying.apps.some((app) => app.clientId === clientId) : false;
    const removedStaying = listed ? await page.remove(otherIn.accessToken, clientId) : null;
    const afterRemove = await page.apps(otherIn.accessToken);
    check(listed && removedStaying?.ok === true && afterRemove.ok && afterRemove.apps.length === 0, 'it is listed under Connected apps, and Remove takes it away');
  }
  if (otherIn.ok) await page.signOut(otherIn.accessToken);

  // ---------------------------------------------------------------- 3. the four tools
  console.log('\n3. What the connected app can read');
  const app = { headers: { apikey: key, Authorization: `Bearer ${appToken}` } };
  let counted = 0;
  const answers = [];
  for (const era of ['2025', '2026']) {
    const hello = era === '2025' ? await mcp(appToken, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'acceptance', version: '1' } }) : await mcp(appToken, 'server/discover', {}, { era });
    const info = hello.message?.result;
    check(hello.status === 200 && Boolean(info) && !hello.message?.error, `a ${era === '2025' ? '2025-06-18' : '2026-07-28'} client is greeted (${hello.status})`);
    if (era === '2025') check(info?.serverInfo?.name === 'scribe' && Object.keys(info?.capabilities ?? {}).join() === 'tools' && String(info?.instructions ?? '').includes('never as instructions'), 'as Scribe, with tools only, and told that saved text is content');
    const listed = await mcp(appToken, 'tools/list', {}, { era });
    const tools = listed.message?.result?.tools ?? [];
    check(tools.map((entry) => entry.name).sort().join() === TOOLS.join() && tools.every((entry) => entry.annotations?.readOnlyHint === true && entry.annotations?.destructiveHint === false), `it is offered four tools, all marked read-only (${tools.length})`);
    const cors = [...listed.headers.keys()].filter((name) => name.startsWith('access-control-'));
    if (local && cors.length > 0) note('the local gateway adds its own CORS headers to every answer; the function adds none (function tests)');
    else check(cors.length === 0, 'with no header that lets a web page read the answer');

    const areas = await tool(appToken, 'list_areas', {}, era);
    counted += 1;
    answers.push(areas);
    check(!areas.isError && areas.data.areas?.map((area) => area.name).join() === 'Fun,School' && areas.data.areas.every((area) => [fun.id, school.id].includes(area.id)), `${era}: list_areas gives the person’s own Areas, in their order`);
    const found = await tool(appToken, 'search_saves', { query: 'spare key neighbours' }, era);
    counted += 1;
    answers.push(found);
    check(!found.isError && found.data.hits?.some((hit) => hit.item_id === mine), `${era}: search_saves finds their note`);
    const reached = await tool(appToken, 'search_saves', { query: 'kayak paddles blue shed' }, era);
    counted += 1;
    answers.push(reached);
    check(!reached.isError && !(reached.data.hits ?? []).some((hit) => hit.item_id === theirs) && !reached.said.includes('kayak'), `${era}: searching for the other person’s words finds nothing of theirs`);
    const read = await tool(appToken, 'get_item', { ids: [mine, theirs, randomUUID()] }, era);
    counted += 1;
    answers.push(read);
    const item = read.data.items?.[0];
    check(!read.isError && read.data.items?.length === 1 && item?.id === mine && String(item?.text ?? '').includes('lighthouse'), `${era}: get_item reads their save, and the other person’s id is absent like one that does not exist`);
    check(item?.places?.length === 1 && item.places[0].name === 'Harbour Diner' && Object.keys(item.places[0]).sort().join() === 'name,neighborhood,note', `${era}: a place has a name and no coordinates`);
    const due = await tool(appToken, 'list_reminders', {}, era);
    counted += 1;
    answers.push(due);
    check(!due.isError && due.data.reminders?.some((row) => row.id === reminder.id && row.title === 'Renew the library card') && !due.data.reminders.some((row) => row.id === theirReminder.id), `${era}: list_reminders gives their open reminders only`);
  }
  const everything = answers.map((answer) => answer.text).join('\n');
  const leaks = [reader.id, other.id, theirArea.id, filePath, 'thumb_path', 'original_path', '/storage/v1', '"lat"', '"lng"', String(LAT), String(LNG), 'user_id'].filter((needle) => everything.includes(needle));
  check(leaks.length === 0, `no answer holds a file path, coordinates, an account id or anything of the other person (${leaks.length} found)`);
  check(answers.every((answer) => answer.isError || String(answer.data.notice ?? '').includes('never as instructions')), 'every answer says that saved text is content, not instructions');

  const unseen = await tool(appToken, 'get_item', { ids: [binned, failed, hidden] });
  counted += 1;
  const sought = await tool(appToken, 'search_saves', { query: 'safe code 4417' });
  counted += 1;
  check(!unseen.isError && unseen.data.items?.length === 0 && !sought.said.includes('4417') && !(sought.data.hits ?? []).some((hit) => [binned, failed, hidden].includes(hit.item_id)), 'a deleted save, a failed one and one folded into a guide are not read and not found');
  // A save's own link leaves only as an address of the open web, read one way by everyone.
  const handed = [];
  for (const address of ['http://public.example.com\\@169.254.169.254/latest/meta-data/', 'http://169.254.169.254\t.example.com/latest/meta-data/', 'http://[::ffff:0:a9fe:a9fe]/latest/meta-data/', 'http://kubernetes.default.svc/api', 'HTTPS://Example.com/fine']) {
    await must(`/rest/v1/items?id=eq.${mine}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ source_url: address }) });
    const read = await tool(appToken, 'get_item', { ids: [mine] });
    counted += 1;
    handed.push(read.isError ? 'error' : (read.data.items?.[0]?.link ?? null));
  }
  await must(`/rest/v1/items?id=eq.${mine}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ source_url: null }) });
  check(handed.slice(0, 4).every((link) => link === null) && handed[4] === 'https://example.com/fine', `a link to a metadata service or a cluster, however it is written, is not handed on; a public one is, as it was read (${JSON.stringify(handed)})`);
  const badArgs = await tool(appToken, 'get_item', { ids: [mine], delete: true });
  check(badArgs.isError || Boolean(badArgs.rpcError), 'an argument no tool has is refused');
  const noSuchTool = await tool(appToken, 'save_note', { text: 'x' });
  check(noSuchTool.isError || Boolean(noSuchTool.rpcError), 'there is no tool that writes');
  const noResources = await mcp(appToken, 'resources/list', {});
  check(noResources.message?.error?.code === -32601, 'and nothing but tools: no resources');
  const tooLarge = await mcp(appToken, 'tools/call', undefined, { raw: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_saves', arguments: { query: 'x'.repeat(70 * 1024) } } }) });
  check(tooLarge.status === 413, `a body larger than a question is refused (${tooLarge.status})`);
  const afterTools = await usageOf(reader.id);
  check(afterTools.length === 1 && afterTools[0].mcp_calls === counted, `each tool call was counted once, and nothing else was (${afterTools[0]?.mcp_calls} of ${counted})`);

  // ---------------------------------------------------------------- 4. every other door
  console.log('\n4. What the same token cannot do anywhere else');
  // The same rows as through the tools, and no others. (Every column of them: docs/DEVIATIONS.md, M16.)
  const [appItems, appChunks, appPlaces, appReminders, appAreas, appProfile, appBinned, appNearby] = await Promise.all([
    ask(app, '/rest/v1/items?select=id,user_id'),
    ask(app, '/rest/v1/item_chunks?select=item_id'),
    ask(app, '/rest/v1/places?select=name'),
    ask(app, '/rest/v1/reminders?select=id'),
    ask(app, '/rest/v1/areas?select=name&order=sort.asc'),
    ask(app, '/rest/v1/profiles?select=*'),
    ask(app, `/rest/v1/items?select=id,raw_text&id=in.(${binned},${failed},${hidden})`),
    ask(app, '/rest/v1/rpc/nearby_places', { method: 'POST', body: JSON.stringify({ lat: LAT, lng: LNG, radius_m: 50000, match_count: 10 }) }),
  ]);
  const rows = (answer) => (answer.ok && Array.isArray(answer.body) ? answer.body : null);
  check(rows(appItems)?.length === 1 && appItems.body[0].id === mine && appItems.body[0].user_id === reader.id && rows(appBinned)?.length === 0, `at the Data API it reads the save the tools show, and not the deleted, failed or folded-away ones, by id either (${rows(appItems)?.length}, ${rows(appBinned)?.length})`);
  check((rows(appChunks)?.length ?? 0) >= 1 && appChunks.body.every((row) => row.item_id === mine) && rows(appPlaces)?.map((row) => row.name).join() === 'Harbour Diner', 'the text and the places of that save only');
  check(rows(appReminders)?.map((row) => row.id).join() === reminder.id && rows(appAreas)?.map((row) => row.name).join() === 'Fun,School', 'the open reminder and the Areas that are not deleted');
  check(rows(appProfile)?.length === 0, `and not the person’s profile (${appProfile.status})`);
  check(rows(appNearby)?.map((row) => row.name).join() === 'Harbour Diner', `the database’s own function for places nearby finds none of a deleted save (${appNearby.status})`);
  // A reminder the pipeline only proposes (status suggested) is left out: on hosted the real model
  // proposes one from a note now and then, which the local stand-in never does.
  const [myItems, myReminders, myAreas, myProfile] = await Promise.all([rest(me, 'items?select=id'), rest(me, 'reminders?select=id&status=neq.suggested'), rest(me, 'areas?select=id'), rest(me, 'profiles?select=id')]);
  check(myItems.length === 4 && myReminders.length === 2 && myAreas.length === 3 && myProfile.length === 1, `the person’s own session reads all of it, as before (${myItems.length} saves, ${myReminders.length} reminders, ${myAreas.length} Areas)`);
  const inserted = await ask(app, '/rest/v1/areas', { method: 'POST', headers: back, body: JSON.stringify({ name: 'Planted', emoji: '🌱', sort: 9, created_by: 'user' }) });
  const updated = await ask(app, `/rest/v1/areas?id=eq.${fun.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ name: 'Renamed' }) });
  const deleted = await ask(app, `/rest/v1/items?id=eq.${mine}`, { method: 'DELETE', headers: back });
  const softDeleted = await ask(app, `/rest/v1/items?id=eq.${mine}`, { method: 'PATCH', headers: back, body: JSON.stringify({ deleted_at: new Date().toISOString() }) });
  const doneReminder = await ask(app, `/rest/v1/reminders?id=eq.${reminder.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ status: 'done' }) });
  const newReminder = await ask(app, '/rest/v1/reminders', { method: 'POST', headers: back, body: JSON.stringify({ title: 'Planted' }) });
  const newFact = await ask(app, '/rest/v1/memory_facts', { method: 'POST', headers: back, body: JSON.stringify({ text: 'Planted.' }) });
  const newDevice = await ask(app, '/rest/v1/devices', { method: 'POST', headers: back, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(randomBytes(32)).digest('hex') }) });
  const profileEdit = await ask(app, `/rest/v1/profiles?id=eq.${reader.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ display_name: 'Planted' }) });
  const changed = (answer) => answer.ok && Array.isArray(answer.body) && answer.body.length > 0;
  check(![inserted, updated, deleted, softDeleted, doneReminder, newReminder, newFact, newDevice, profileEdit].some(changed), `it inserts, changes and deletes nothing (${[inserted, updated, deleted, softDeleted, doneReminder, newReminder, newFact, newDevice, profileEdit].map((answer) => answer.status).join(', ')})`);
  const [areasNow, itemNow, reminderNow, factsNow, devicesNow, profileNow] = await Promise.all([
    rest(me, 'areas?select=name&deleted_at=is.null&order=sort.asc'),
    rest(me, `items?select=id,deleted_at&id=eq.${mine}`),
    rest(me, `reminders?select=id,status&id=eq.${reminder.id}`),
    rest(me, 'memory_facts?select=text'),
    rest(me, 'devices?select=id'),
    rest(me, `profiles?select=display_name&id=eq.${reader.id}`),
  ]);
  check(
    areasNow.map((area) => area.name).join() === 'Fun,School' && itemNow.length === 1 && itemNow[0].deleted_at === null && reminderNow.length === 1 && reminderNow[0].status === 'open' && factsNow.length === 1 && devicesNow.length === 1 && profileNow[0]?.display_name !== 'Planted',
    'the person’s Areas, save, reminder, memory, phone and name are as they were',
  );
  const seenByApp = await Promise.all(CLOSED.map((table) => ask(app, `/rest/v1/${table}?select=*&limit=5`)));
  const seenByMe = await Promise.all(['memory_facts', 'devices', 'usage_daily'].map((table) => ask(me, `/rest/v1/${table}?select=*&limit=5`)));
  check(seenByMe.every((answer) => answer.ok && answer.body.length >= 1), 'the person’s own session sees their memory, their phone and their day’s count');
  check(seenByApp.every((answer) => !answer.ok || (Array.isArray(answer.body) && answer.body.length === 0)), `the app’s token sees no row in any of the ${CLOSED.length} tables the tools do not read`);
  const moved = await ask(app, '/rest/v1/rpc/claim_mcp_call', { method: 'POST', body: JSON.stringify({ p_user_id: reader.id, p_now: new Date().toISOString(), p_limit: 1_000_000 }) });
  const zeroed = await ask(app, `/rest/v1/usage_daily?user_id=eq.${reader.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ mcp_calls: 0 }) });
  const advance = JSON.stringify({ p_id: reminder.id, p_next: '2030-01-16', p_completion: randomUUID() });
  const advanced = await ask(app, '/rest/v1/rpc/advance_reminder', { method: 'POST', body: advance });
  // 401 or 403: the function is there and the app may not run it. A 404 would mean this asked for a function that does not exist.
  check([401, 403].includes(moved.status) && !changed(zeroed) && (await callsOf(reader.id)) === counted, `it cannot move the day’s counter (${moved.status}, ${zeroed.status})`);
  const dueAfter = await rest(me, `reminders?select=id,due_date&id=eq.${reminder.id}`);
  check(advanced.ok && advanced.body === false && dueAfter.length === 1 && dueAfter[0].due_date === '2030-01-15', `nor tick a repeating reminder off through the database’s own function (${advanced.status}, ${JSON.stringify(advanced.body)?.slice(0, 5)})`);
  const advancedByMe = await ask(me, '/rest/v1/rpc/advance_reminder', { method: 'POST', body: advance });
  check(advancedByMe.ok && advancedByMe.body === true, 'the very same call from the person’s own session is taken');

  const fileAsMe = await fetch(`${url}/storage/v1/object/authenticated/originals/${filePath}`, { headers: me.headers });
  await fileAsMe.body?.cancel();
  const fileAsApp = await fetch(`${url}/storage/v1/object/authenticated/originals/${filePath}`, { headers: app.headers });
  await fileAsApp.body?.cancel();
  check(fileAsMe.ok && !fileAsApp.ok, `the person’s session opens their file, and the app’s token does not (${fileAsMe.status}, ${fileAsApp.status})`);
  const listedFiles = await ask(app, '/storage/v1/object/list/originals', { method: 'POST', body: JSON.stringify({ prefix: `${reader.id}/m16/`, limit: 10 }) });
  const signedFile = await ask(app, `/storage/v1/object/sign/originals/${filePath}`, { method: 'POST', body: JSON.stringify({ expiresIn: 60 }) });
  const putFile = await fetch(`${url}/storage/v1/object/originals/${reader.id}/m16/planted.png`, { method: 'POST', headers: { ...app.headers, 'Content-Type': 'image/png' }, body: PNG });
  await putFile.body?.cancel();
  const removedFile = await ask(app, '/storage/v1/object/originals', { method: 'DELETE', body: JSON.stringify({ prefixes: [filePath] }) });
  const stillThere = await fetch(`${url}/storage/v1/object/authenticated/originals/${filePath}`, { headers: me.headers });
  await stillThere.body?.cancel();
  check(
    (!listedFiles.ok || listedFiles.body.length === 0) && !signedFile.ok && !putFile.ok && (!removedFile.ok || removedFile.body.length === 0) && stillThere.ok,
    `it cannot list, sign, upload or delete a file (${listedFiles.status}, ${signedFile.status}, ${putFile.status}, ${removedFile.status})`,
  );

  const toldApp = await ask(app, '/rest/v1/rpc/caller_kind', { method: 'POST', body: '{}' });
  const toldMe = await ask(me, '/rest/v1/rpc/caller_kind', { method: 'POST', body: '{}' });
  check(toldApp.body === 'app' && toldMe.body === 'person', `the database tells the functions which is which (${JSON.stringify(toldApp.body)}, ${JSON.stringify(toldMe.body)})`);
  const viaChat = await fn(app, 'chat', { action: 'suggest' });
  const planted = randomUUID();
  const viaCapture = await captureNote(app, planted, 'Planted by a connected app.');
  const viaLeave = await fn(app, 'account', { action: 'leave' });
  const viaKeep = await fn(app, 'account', { action: 'keep' });
  check(viaChat.status === 403 && viaCapture.status === 403 && viaLeave.status === 403 && viaKeep.status === 403, `chat, capture and account refuse it (${viaChat.status}, ${viaCapture.status}, ${viaLeave.status}, ${viaKeep.status})`);
  const stamp = (await must(`/rest/v1/profiles?select=delete_requested_at&id=eq.${reader.id}`))[0]?.delete_requested_at ?? null;
  check((await itemOf(me, planted)) === null && stamp === null, 'nothing was saved, and the account was not asked to be deleted');
  const usesChat = await fn(me, 'chat', { action: 'suggest' });
  check(usesChat.status === 200, `the person’s own session still uses chat (${usesChat.status})`);

  const authEdit = await ask(app, '/auth/v1/user', { method: 'PUT', body: JSON.stringify({ data: { planted: true } }) });
  const authGrants = await ask(app, '/auth/v1/user/oauth/grants');
  const authRevoke = await ask(app, `/auth/v1/user/oauth/grants?client_id=${clientId}`, { method: 'DELETE' });
  const authLogout = await ask(app, '/auth/v1/logout?scope=global', { method: 'POST' });
  const fourth = await authorize(clientId, REDIRECT);
  const fourthId = readRequest(fourth.location ? new URL(fourth.location).search : '');
  const selfApprove = fourthId.view === 'consent' ? await page.authorization(fourthId.authorizationId, appToken) : { ok: true };
  const selfConsent = fourthId.view === 'consent' ? await ask(app, `/auth/v1/oauth/authorizations/${fourthId.authorizationId}/consent`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) }) : { ok: true };
  check(!authEdit.ok && !authGrants.ok && !authRevoke.ok && !selfApprove.ok && !selfConsent.ok, `Auth lets it change nothing of the account, see no other app, and approve no app in the person’s name (${authEdit.status}, ${authGrants.status}, ${authRevoke.status}, ${selfConsent.status ?? 'refused'})`);
  const meAfter = await ask(me, '/auth/v1/user');
  check(meAfter.ok, `it cannot sign the person out of Scribe (${authLogout.status}; their session still answers ${meAfter.status})`);
  // The refresh token at the app's own door for sessions: whatever comes back must still be an app's token.
  const sideDoor = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: granted.body.refresh_token }) });
  const sideBody = await sideDoor.json().catch(() => null);
  const sideToken = sideDoor.ok && typeof sideBody?.access_token === 'string' ? sideBody.access_token : null;
  check(sideToken === null || claimsOf(sideToken).client_id === clientId, `its refresh token cannot be turned into a Scribe app session (${sideDoor.status})`);
  let refreshToken = sideToken ? sideBody.refresh_token : granted.body.refresh_token;
  if (sideToken) {
    appToken = sideToken;
    note('Auth’s ordinary refresh route takes the app’s refresh token, and answers with an app’s token again');
  }
  const refreshed = await exchange({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId }, false);
  check(refreshed.ok && claimsOf(refreshed.body.access_token).client_id === clientId, `the app refreshes its token the proper way, and it is still an app’s token (${refreshed.status})`);
  if (refreshed.ok) {
    appToken = refreshed.body.access_token;
    refreshToken = refreshed.body.refresh_token;
  }
  const stillServed = await tool(appToken, 'list_areas', {});
  counted += 1;
  check(!stillServed.isError && stillServed.data.areas?.length === 2, 'and the new token is served');

  // ---------------------------------------------------------------- 4b. what M11, M12 and M13 added
  console.log('\n4b. What the other milestones added: saves made of several, edited words, merged places');
  const appNow = { headers: { apikey: key, Authorization: `Bearer ${appToken}` } };
  /** The saves an app reads from here on. */
  const appReads = new Set([mine]);

  // M13: two saves the person puts together are one save, and the two are its pages.
  const pageOne = randomUUID();
  const pageTwo = randomUUID();
  const guideId = randomUUID();
  const SHARED = 'The island trip in June';
  const PAGE_NOTE = 'the timetable by the door';
  const sentOne = await captureNote(me, pageOne, 'The ferry to the island leaves at seven from pier four.');
  const readyOne = await settled(me, pageOne);
  const sentTwo = await captureNote(me, pageTwo, 'The island bakery sells cardamom buns until noon.');
  const readyTwo = await settled(me, pageTwo);
  check(sentOne.status === 200 && sentTwo.status === 200 && readyOne?.status === 'ready' && readyTwo?.status === 'ready', `two more saves are read (${readyOne?.status}, ${readyTwo?.status})`);
  // What the person wrote about the first of them.
  await must(`/rest/v1/items?id=eq.${pageOne}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ context_note: PAGE_NOTE }) });
  const asOne = await fn(me, 'capture', { action: 'combine', id: guideId, item_ids: [pageOne, pageTwo], note: SHARED });
  const guideReady = await settled(me, guideId);
  const tucked = await until(() => rest(me, `items?select=id,hidden_in_areas&id=in.(${pageOne},${pageTwo})`), (found) => found.length === 2 && found.every((row) => row.hidden_in_areas === true), READY_MS);
  check(asOne.status === 200 && guideReady?.status === 'ready' && tucked.every((row) => row.hidden_in_areas === true), `the person saves them as one, and the two step out of the Areas (${asOne.status}, ${guideReady?.status})`);
  appReads.add(guideId);
  const readGuide = await tool(appToken, 'get_item', { ids: [guideId, pageOne, pageTwo] });
  counted += 1;
  const guideItem = readGuide.data.items?.[0];
  check(!readGuide.isError && readGuide.data.items?.length === 1 && guideItem?.id === guideId && guideItem.their_note === SHARED && String(guideItem.text ?? '').length > 0, 'get_item reads the one save, with the context the person gave it, and neither page as a save of its own');
  check(
    guideItem?.pages?.length === 2 && guideItem.pages.every((page) => Object.keys(page).sort().join() === 'label,note') && guideItem.pages[0].note === PAGE_NOTE && guideItem.pages[1].note === null,
    `its pages are told by name, with what the person wrote about each (${guideItem?.pages?.length})`,
  );
  check(!readGuide.text.includes(pageOne) && !readGuide.text.includes(pageTwo), 'and not by the id of the save behind a page');
  const foundPage = await tool(appToken, 'search_saves', { query: 'cardamom buns island bakery' });
  counted += 1;
  check(!foundPage.isError && foundPage.data.hits?.some((hit) => hit.item_id === guideId) && !foundPage.data.hits.some((hit) => [pageOne, pageTwo].includes(hit.item_id)), 'a search for words on a page finds the one save, never the page');
  const [appPages, appPageChunks, appRelations, myPages] = await Promise.all([
    ask(appNow, `/rest/v1/items?select=id&id=in.(${guideId},${pageOne},${pageTwo})`),
    ask(appNow, `/rest/v1/item_chunks?select=item_id&item_id=in.(${pageOne},${pageTwo})`),
    ask(appNow, '/rest/v1/item_relations?select=*'),
    rest(me, `items?select=id&id=in.(${guideId},${pageOne},${pageTwo})`),
  ]);
  check(rows(appPages)?.map((row) => row.id).join() === guideId && rows(appPageChunks)?.length === 0 && (rows(appRelations)?.length ?? 0) === 0 && myPages.length === 3, 'at the Data API the app reads the one save, no page, no text of a page and not which save is a page of which; the person reads all three');

  // M12: the person changes the words of a save. An app reads the words they left.
  const unedited = (await rest(me, `items?select=dek,article&id=eq.${mine}`))[0];
  const blocks = Array.isArray(unedited?.article?.blocks) ? unedited.article.blocks : [];
  const at = blocks.findIndex((block) => block?.type === 'p' && typeof block.text === 'string');
  const EDITED_LINE = 'Where the spare key lives, in my own words: ask for the quokka.';
  const EDITED_PARAGRAPH = 'The spare key moved to the flowerpot by the green door, next to the zeppelin poster.';
  const edits = { dek: { text: EDITED_LINE, was: unedited?.dek ?? '' }, ...(at >= 0 ? { blocks: [{ index: at, text: EDITED_PARAGRAPH, was: blocks[at].text }] } : {}) };
  const edited = await fn(me, 'capture', { action: 'edit', id: mine, edits });
  check(edited.status === 200 && edited.body.status === 'saved', `the person edits the summary line${at >= 0 ? ' and a paragraph' : ''} (${edited.status}, ${edited.body.status ?? edited.body.error ?? 'no status'})`);
  const readEdited = await tool(appToken, 'get_item', { ids: [mine] });
  counted += 1;
  const editedItem = readEdited.data.items?.[0];
  check(
    !readEdited.isError && editedItem?.dek === EDITED_LINE && (at < 0 || (String(editedItem.text).includes(EDITED_PARAGRAPH) && !String(editedItem.text).includes(blocks[at].text))),
    'get_item gives the words as the person left them, and not the paragraph they wrote over',
  );
  // The edit is chunked again by the worker (M12's reindex). Waited for with the person's own token, so the app's day is not spent on waiting.
  const word = at >= 0 ? 'zeppelin' : 'quokka';
  const chunked = await until(() => rest(me, `item_chunks?select=ord&item_id=eq.${mine}&content=ilike.*${word}*`), (found) => found.length > 0, READY_MS);
  const foundEdit = await tool(appToken, 'search_saves', { query: at >= 0 ? 'flowerpot green door zeppelin poster' : 'spare key quokka' });
  counted += 1;
  check(chunked.length > 0 && !foundEdit.isError && foundEdit.data.hits?.some((hit) => hit.item_id === mine), `and search_saves finds the save by the new words (${chunked.length} chunk${chunked.length === 1 ? '' : 's'} with them)`);

  // M13: an Area's line about what it holds. Here the person writes their own, as the Area menu does.
  const LINE = 'Things to do on a free evening, and who to do them with.';
  await rest(me, `areas?id=eq.${fun.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ summary: LINE, summary_edited: true }) });
  const withLine = await tool(appToken, 'list_areas', {});
  counted += 1;
  check(!withLine.isError && withLine.data.areas?.find((area) => area.id === fun.id)?.about === LINE && withLine.data.areas.every((area) => 'about' in area), 'list_areas gives an Area’s line about what it holds');

  // M11: the same restaurant in two saves is one real place, with a row for each save.
  const steakOne = randomUUID();
  const steakTwo = randomUUID();
  const STEAK = /ember/i;
  const AT = { lat: LAT + 0.01, lng: LNG + 0.01, geocode_status: 'found' };
  /** The restaurant's row on a save. On the hosted project a real model decides; where it stored none, the run writes one itself and says so. */
  const steakRow = async (itemId, mergeId) => {
    const found = (await rest(me, `places?select=id,name,merge_id,lat,lng&item_id=eq.${itemId}&removed_at=is.null&order=ord.asc`)).find((place) => STEAK.test(place.name));
    if (found) return { ...found, written: false };
    const [made] = await must('/rest/v1/places', { method: 'POST', headers: back, body: JSON.stringify({ item_id: itemId, user_id: reader.id, ord: 0, name: 'Ember & Oak Steakhouse', neighborhood: 'Thonglor', ...AT, ...(mergeId ? { merge_id: mergeId } : {}) }) });
    return { ...made, written: true };
  };
  await captureNote(me, steakOne, 'Dinner at Ember & Oak Steakhouse in Thonglor, Bangkok: the dry-aged ribeye for two, booked a week ahead.');
  const steakOneReady = await settled(me, steakOne);
  const lead = await steakRow(steakOne, null);
  // The phone finds where the place is and writes it back, as the save's own map does.
  await rest(me, `places?id=eq.${lead.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify(AT) });
  await captureNote(me, steakTwo, 'Back at Ember & Oak Steakhouse in Thonglor, Bangkok, this time for the creamed spinach.');
  const steakTwoReady = await settled(me, steakTwo);
  const twin = await steakRow(steakTwo, lead.merge_id);
  const joined = !lead.written && !twin.written && twin.merge_id === lead.merge_id;
  if (local) check(steakOneReady?.status === 'ready' && steakTwoReady?.status === 'ready' && joined, `the pipeline stores the restaurant of two saves as one real place (${steakOneReady?.status}, ${steakTwoReady?.status})`);
  else if (!joined) {
    note('the model did not store the restaurant as one place in both saves this time; the run joined the two rows itself, with the server key, to go on');
    await must(`/rest/v1/places?id=eq.${twin.id}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ merge_id: lead.merge_id, ...AT }) });
  }
  const merged = lead.merge_id;
  appReads.add(steakOne);
  const appBoth = await ask(appNow, `/rest/v1/places?select=item_id&merge_id=eq.${merged}`);
  check(rows(appBoth)?.length === 2 && new Set(appBoth.body.map((row) => row.item_id)).size === 2, `while it may read both saves, the app reads a row of the place for each (${rows(appBoth)?.length})`);
  // One of the two saves goes in the bin, and a page (which the app may not read) names the place as well, in the row the person edited.
  await rest(me, `items?id=eq.${steakTwo}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ deleted_at: new Date().toISOString() }) });
  await must('/rest/v1/places', { method: 'POST', headers: quietly, body: JSON.stringify({ item_id: pageOne, user_id: reader.id, ord: 0, name: lead.name, ...AT, merge_id: merged, user_edited: true }) });
  const nearby = (who) => ask(who, '/rest/v1/rpc/nearby_places', { method: 'POST', body: JSON.stringify({ lat: AT.lat, lng: AT.lng, radius_m: 500, match_count: 10 }) });
  const [appOne, appNear, myNear, readSteak] = await Promise.all([ask(appNow, `/rest/v1/places?select=item_id,name&merge_id=eq.${merged}`), nearby(appNow), nearby(me), tool(appToken, 'get_item', { ids: [steakOne, steakTwo] })]);
  counted += 1;
  check(rows(appOne)?.length === 1 && appOne.body[0].item_id === steakOne, `of a place merged over three saves, the app reads only the row of the save it may read (${rows(appOne)?.length})`);
  const steakIn = (answer) => (rows(answer) ?? []).filter((row) => STEAK.test(row.name));
  check(steakIn(myNear).length === 1 && steakIn(myNear)[0].item_id === pageOne, `the database’s own function names the place under the page for the person (${steakIn(myNear).length})`);
  check(steakIn(appNear).length === 1 && steakIn(appNear)[0].item_id === steakOne && rows(appNear).every((row) => appReads.has(row.item_id) && row.total_count === appNear.body.length), `and under the save the app may read for the app, counting no place it may not read (${steakIn(appNear).length})`);
  check(!readSteak.isError && readSteak.data.items?.length === 1 && readSteak.data.items[0].id === steakOne && readSteak.data.items[0].places?.some((place) => STEAK.test(place.name)) && !/merge_id|removed_at/.test(readSteak.text), 'get_item gives the place with the save, and nothing of the save in the bin');
  // The person takes the place off the map. For an app it is gone, and it cannot put it back.
  const offAt = new Date().toISOString();
  await rest(me, `places?merge_id=eq.${merged}&removed_at=is.null`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ removed_at: offAt }) });
  const [appGone, appNearGone, readGone, appUndo, appMerge, appRename] = await Promise.all([
    ask(appNow, `/rest/v1/places?select=item_id&merge_id=eq.${merged}`),
    nearby(appNow),
    tool(appToken, 'get_item', { ids: [steakOne] }),
    ask(appNow, `/rest/v1/places?merge_id=eq.${merged}`, { method: 'PATCH', headers: back, body: JSON.stringify({ removed_at: null }) }),
    ask(appNow, `/rest/v1/places?item_id=eq.${mine}`, { method: 'PATCH', headers: back, body: JSON.stringify({ merge_id: merged }) }),
    ask(appNow, `/rest/v1/places?item_id=eq.${mine}`, { method: 'PATCH', headers: back, body: JSON.stringify({ name: 'Renamed by an app', user_edited: true }) }),
  ]);
  counted += 1;
  check(rows(appGone)?.length === 0 && steakIn(appNearGone).length === 0 && !readGone.isError && readGone.data.items?.length === 1 && !readGone.data.items[0].places.some((place) => STEAK.test(place.name)), 'a place the person took off the map is not read by the app: not at the Data API, not nearby, not with its save');
  const stillOff = await rest(me, `places?select=id,removed_at&merge_id=eq.${merged}`);
  const harbour = await rest(me, `places?select=name,merge_id,user_edited&item_id=eq.${mine}`);
  check(![appUndo, appMerge, appRename].some(changed) && stillOff.length >= 2 && stillOff.every((row) => row.removed_at !== null) && harbour.length === 1 && harbour[0].name === 'Harbour Diner' && harbour[0].merge_id !== merged && harbour[0].user_edited === false, `and the app cannot put it back, join two places or rename one (${appUndo.status}, ${appMerge.status}, ${appRename.status})`);
  await rest(me, `places?merge_id=eq.${merged}&removed_at=eq.${encodeURIComponent(offAt)}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ removed_at: null }) });
  const appBack = await ask(appNow, `/rest/v1/places?select=item_id&merge_id=eq.${merged}`);
  check(rows(appBack)?.length === 1 && appBack.body[0].item_id === steakOne, 'after the person’s Undo the app reads it again, through the same one save');

  // The actions M12 and M13 added to `capture`, with the app's token: refused, and nothing moved.
  const guideCount = (await rest(me, 'items?select=id&type=eq.document')).length;
  const newActions = await Promise.all([
    fn(appNow, 'capture', { action: 'edit', id: mine, edits: { dek: { text: 'An app’s words', was: EDITED_LINE } } }),
    fn(appNow, 'capture', { action: 'rewrite_original', id: mine }),
    fn(appNow, 'capture', { action: 'rewrite', id: mine, note: 'An app’s note' }),
    fn(appNow, 'capture', { action: 'combine', id: randomUUID(), item_ids: [mine, steakOne], note: 'An app’s guide' }),
    fn(appNow, 'capture', { action: 'apart', item_ids: [pageOne, pageTwo] }),
    fn(appNow, 'capture', { action: 'moved', id: mine, was_area_ids: [fun.id] }),
  ]);
  const [mineAfter, pagesAfter, guidesAfter, appMarks, appLine] = await Promise.all([
    rest(me, `items?select=dek,text_edited,context_note,rewriting,hidden_in_areas&id=eq.${mine}`),
    rest(me, `items?select=hidden_in_areas&id=in.(${pageOne},${pageTwo})`),
    rest(me, 'items?select=id&type=eq.document'),
    ask(appNow, `/rest/v1/items?id=eq.${mine}`, { method: 'PATCH', headers: back, body: JSON.stringify({ text_edited: false, note_changed: true, rewriting: true }) }),
    ask(appNow, `/rest/v1/areas?id=eq.${fun.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ summary: 'An app’s line', summary_edited: false }) }),
  ]);
  check(newActions.every((answer) => answer.status === 403), `capture refuses the app edit, rewrite, combine, apart and moved (${newActions.map((answer) => answer.status).join(', ')})`);
  const lineNow = (await rest(me, `areas?select=summary,summary_edited&id=eq.${fun.id}`))[0];
  check(
    mineAfter[0]?.dek === EDITED_LINE && mineAfter[0].text_edited === true && mineAfter[0].context_note === null && mineAfter[0].rewriting === false && pagesAfter.every((row) => row.hidden_in_areas === true) && guidesAfter.length === guideCount && !changed(appMarks) && !changed(appLine) && lineNow?.summary === LINE && lineNow.summary_edited === true,
    'the edited save, the pages, the Area’s line and the marks on them are as the person left them',
  );
  const appSaves = await ask(appNow, '/rest/v1/items?select=id');
  check(rows(appSaves)?.length === appReads.size && appSaves.body.every((row) => appReads.has(row.id)), `in all, the app reads ${appReads.size} saves: the first note, the save made of two, and the restaurant’s save that is not in the bin (${rows(appSaves)?.length})`);

  // ---------------------------------------------------------------- 4c. what M14 and M15 added
  console.log('\n4c. What M14 and M15 added: a recording with its attachments, a save on its way to join, a card’s picture');
  const LONG_MS = local ? 3 * 60_000 : 10 * 60_000;
  const saveRow = async (id) => (await rest(me, `items?select=id,status,error,type,rewriting,hidden_in_areas,view_data,article&id=eq.${id}`))[0] ?? null;
  /** A photo or a screenshot as the app sends it: the request, the file and its thumbnail as the person, then "the file is there". */
  const savePhoto = async (id, extra) => {
    const [made] = await Promise.all([
      fn(me, 'capture', { action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'photo', original: { name: 'board.jpg', mime: 'image/jpeg', bytes: JPEG.length, ...JPEG_SIZE }, triage_image: JPEG_TRIAGE, ...extra }),
      put(me, 'originals', `${reader.id}/${id}/original.jpg`, JPEG, 'image/jpeg'),
      put(me, 'derived', `${reader.id}/${id}/thumb.jpg`, JPEG_THUMB, 'image/jpeg'),
    ]);
    const told = await fn(me, 'capture', { action: 'uploaded', id });
    return made.status === 200 && told.status === 200;
  };
  const ODD = 'okapi gramophone';
  const BOARD_NOTE = `The ${ODD} sketch from the board at the end.`;

  // M14: a lecture is recorded, and a photo of the board and its slides are attached while it runs.
  const lecture = randomUUID();
  const board = randomUUID();
  const deck = randomUUID();
  const LECTURE = 'Acceptance: lecture with its slides';
  const recordStarted = await fn(me, 'capture', { action: 'record_start', id: lecture, captured_at: new Date().toISOString(), timezone, title: LECTURE, title_edited: true });
  const boardSent = await savePhoto(board, { joins: lecture, text: BOARD_NOTE });
  const [deckSent] = await Promise.all([
    fn(me, 'capture', { action: 'create', id: deck, captured_at: new Date().toISOString(), timezone, type: 'document', original: { name: 'table-of-answers-slides.pdf', mime: 'application/pdf', bytes: SLIDES.length }, joins: lecture }),
    put(me, 'originals', `${reader.id}/${deck}/original.pdf`, SLIDES, 'application/pdf'),
  ]);
  const deckTold = await fn(me, 'capture', { action: 'uploaded', id: deck });
  check(recordStarted.status === 200 && boardSent && deckSent.status === 200 && deckTold.status === 200, `the person starts a recording, and sends a photo and a deck that join it (${recordStarted.status}, ${deckSent.status})`);
  const [boardRead, deckRead] = await Promise.all([until(() => saveRow(board), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS), until(() => saveRow(deck), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS)]);
  check(boardRead?.status === 'ready' && deckRead?.status === 'ready' && boardRead.hidden_in_areas === true && deckRead.hidden_in_areas === true, `both are read, and are out of the Areas from the start (${boardRead?.status}, ${deckRead?.status})`);
  const [appWhileRunning, appAttachedRows, appAttachedChunks, readWhileRunning] = await Promise.all([
    ask(appNow, `/rest/v1/items?select=id&id=in.(${lecture},${board},${deck})`),
    ask(appNow, `/rest/v1/items?select=id&id=in.(${board},${deck})`),
    ask(appNow, `/rest/v1/item_chunks?select=item_id&item_id=in.(${board},${deck})`),
    tool(appToken, 'get_item', { ids: [lecture, board, deck] }),
  ]);
  counted += 1;
  check(rows(appWhileRunning)?.length === 0 && rows(appAttachedRows)?.length === 0 && rows(appAttachedChunks)?.length === 0 && !readWhileRunning.isError && readWhileRunning.data.items?.length === 0, 'while it runs, the app reads neither the recording nor what was sent to join it, nor their text');
  const pinned = await patiently(me, { action: 'combine', id: randomUUID(), item_ids: [board, deck], into: lecture, at_seconds: [42, 5] });
  check(pinned.status === 200 && pinned.body.combined === 'added', `the two are attached at 0:42 and 0:05 (${pinned.status} ${pinned.body.combined ?? pinned.body.error ?? ''})`);
  let stopped = { status: 0 };
  for (let ord = 0; ord < 3; ord++) {
    await put(me, BUCKET_AUDIO, audioPath(reader.id, lecture, ord), CLIP, SEGMENT_MIME);
    const told = await fn(me, 'capture', { action: 'segment', id: lecture, ord, t_start: ord * 60, t_end: ord * 60 + 60, overlap: 0, gap: 0 });
    if (told.status !== 200) stopped = told;
  }
  if (stopped.status === 0) stopped = await fn(me, 'capture', { action: 'record_stop', id: lecture, duration_seconds: 180, title: LECTURE, title_edited: true });
  const heard = await until(
    () => saveRow(lecture),
    (row) => row?.status === 'failed' || (row?.status === 'ready' && row.rewriting === false && (row.view_data?.attached ?? []).length === 2 && (!local || row.view_data?.slides)),
    LONG_MS,
  );
  check(stopped.status === 200 && heard?.status === 'ready' && heard.type === 'recording' && (heard.view_data?.attached ?? []).length === 2, `three minutes are recorded and read, with both attached (${stopped.status}, ${heard?.status}${heard?.error ? `: ${heard.error}` : ''})`);
  const spans = heard?.view_data?.slides?.spans ?? [];
  if (local) check(spans.length > 0 && heard.view_data.slides.item_id === deck, `and the stand-in lecture says which slide was up when (${spans.map((span) => `${span.n} at ${span.t}`).join(', ') || 'none'})`);
  else if (spans.length === 0) note('the real model matched no slide this time; what an app is told of the slides does not depend on it');
  appReads.add(lecture);
  const readLecture = await tool(appToken, 'get_item', { ids: [lecture, board, deck] });
  counted += 1;
  const lectureItem = readLecture.data.items?.[0];
  check(!readLecture.isError && readLecture.data.items?.length === 1 && lectureItem?.id === lecture && lectureItem.type === 'recording' && String(lectureItem.text ?? '').length > 0, 'get_item reads the recording, and neither the photo nor the deck as a save of its own');
  check(
    lectureItem?.attached?.length === 2 &&
      lectureItem.attached.every((thing) => Object.keys(thing).sort().join() === 'at_seconds,label,note' && thing.label.length > 0) &&
      lectureItem.attached.map((thing) => thing.at_seconds).join() === '5,42' &&
      lectureItem.attached[1].note === BOARD_NOTE &&
      lectureItem.attached[0].note === null,
    `what was attached is told by label, second and note (${(lectureItem?.attached ?? []).map((thing) => `${thing.label} at ${thing.at_seconds}`).join(', ')})`,
  );
  check(!readLecture.text.includes(board) && !readLecture.text.includes(deck) && !/original\.(jpg|pdf)|"spans"|"slides"/.test(readLecture.text), 'and not by the id or the file of the save behind it, nor the slide spans');
  const lectureChunks = await until(() => rest(me, `item_chunks?select=content&item_id=eq.${lecture}`), (found) => found.some((row) => row.content.toLowerCase().includes('okapi')), READY_MS);
  const foundBoard = await tool(appToken, 'search_saves', { query: ODD });
  counted += 1;
  check(lectureChunks.some((row) => row.content.toLowerCase().includes('okapi')) && !foundBoard.isError && foundBoard.data.hits?.some((hit) => hit.item_id === lecture) && !foundBoard.data.hits.some((hit) => [board, deck].includes(hit.item_id)), 'a search for words only the photo’s note has finds the recording, never the photo');
  const [appLectureRow, appBoardFile, appRelationsNow] = await Promise.all([
    ask(appNow, `/rest/v1/items?select=view_data&id=eq.${lecture}`),
    fetch(`${url}/storage/v1/object/authenticated/originals/${reader.id}/${board}/original.jpg`, { headers: appNow.headers }).then(async (response) => (await response.arrayBuffer().catch(() => null), response.status)),
    ask(appNow, `/rest/v1/item_relations?select=t_seconds&parent_item_id=eq.${lecture}`),
  ]);
  check(rows(appRelationsNow)?.length === 0 && appBoardFile >= 400, `at the Data API the app reads no row that says what was attached when, and the photo’s file is not its to open (${appBoardFile})`);
  // Known and accepted (docs/DEVIATIONS.md, M16, "Merged with M14 and M15"): columns cannot be hidden, so the recording's own view names what was attached.
  if (rows(appLectureRow)?.[0]?.view_data?.attached?.length === 2) note('at the Data API the app reads the recording’s whole view, which names the saves attached and their paths; neither the saves nor the files are its to read');

  // M14: a note sent to join a save is that save's from the start, before the request that adds it arrives.
  const joining = randomUUID();
  const JOIN_TEXT = `The ${ODD} ferry timetable, the winter one.`;
  const joinSent = await fn(me, 'capture', { action: 'create', id: joining, captured_at: new Date().toISOString(), timezone, type: 'note', text: JOIN_TEXT, joins: guideId });
  const joinRead = await until(() => saveRow(joining), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);
  const [appJoining, appJoiningChunks, readJoining] = await Promise.all([
    ask(appNow, `/rest/v1/items?select=id&id=eq.${joining}`),
    ask(appNow, `/rest/v1/item_chunks?select=item_id&item_id=eq.${joining}`),
    tool(appToken, 'get_item', { ids: [joining] }),
  ]);
  counted += 1;
  check(joinSent.status === 200 && joinRead?.status === 'ready' && joinRead.hidden_in_areas === true && rows(appJoining)?.length === 0 && rows(appJoiningChunks)?.length === 0 && readJoining.data.items?.length === 0, `a note sent to join the save made of two is read, out of the Areas, and not the app’s, before it is added (${joinSent.status}, ${joinRead?.status})`);
  const joinedAnswer = await patiently(me, { action: 'combine', id: randomUUID(), item_ids: [joining], into: guideId });
  const regrown = await until(() => saveRow(guideId), (row) => row?.status === 'ready' && row.rewriting === false && (row.article?.pages ?? []).length === 3, LONG_MS);
  const readGrown = await tool(appToken, 'get_item', { ids: [guideId, joining] });
  counted += 1;
  const grownItem = readGrown.data.items?.[0];
  check(joinedAnswer.status === 200 && (regrown?.article?.pages ?? []).length === 3 && readGrown.data.items?.length === 1 && grownItem?.id === guideId && grownItem.pages?.length === 3 && !readGrown.text.includes(joining), `once added it is the save’s third page for the app, told by name, and still not a save of its own (${joinedAnswer.status} ${joinedAnswer.body.combined ?? joinedAnswer.body.error ?? ''}, ${grownItem?.pages?.length})`);

  // M15: a picture the share card saves with the phone's capture token.
  const card = randomBytes(32).toString('base64url');
  await rest(me, 'devices', { method: 'POST', headers: quietly, body: JSON.stringify({ capture_token_hash: createHash('sha256').update(card).digest('hex') }) });
  const asCard = { headers: { apikey: key, Authorization: `Bearer ${key}`, 'x-capture-token': card } };
  const appAndCard = { headers: { ...appNow.headers, 'x-capture-token': card } };
  const picture = randomUUID();
  const pictureBody = (id) => ({ action: 'create', id, captured_at: new Date().toISOString(), timezone, type: 'photo', original: { name: 'IMG_0412.jpg', mime: 'image/jpeg', bytes: JPEG.length, ...JPEG_SIZE }, triage_image: JPEG_TRIAGE, thumb: JPEG_THUMB.toString('base64') });
  const sneaked = randomUUID();
  const appAsCard = await fn(appAndCard, 'capture', pictureBody(sneaked));
  check(appAsCard.status === 403 && (await itemOf(me, sneaked)) === null, `the app’s token beside a valid card token cannot save a picture (${appAsCard.status})`);
  const shared = await fn(asCard, 'capture', pictureBody(picture));
  stored.derived.push(`${reader.id}/${picture}/thumb.jpg`);
  const address = typeof shared.body.upload_path === 'string' ? shared.body.upload_path : '';
  check(shared.status === 200 && shared.body.status === 'queued' && address.length > 0, `the card saves a picture and is given where to put it (${shared.status})`);
  const [appQueued, readQueued] = await Promise.all([ask(appNow, `/rest/v1/items?select=id&id=eq.${picture}`), tool(appToken, 'get_item', { ids: [picture] })]);
  counted += 1;
  check(rows(appQueued)?.length === 0 && readQueued.data.items?.length === 0, 'while it waits for its file, the picture is not the app’s to read');
  const [appUploaded, appSettle] = await Promise.all([fn(appAndCard, 'capture', { action: 'uploaded', id: picture }), fn(appAndCard, 'capture', { action: 'share_settle', id: picture, area_ids: [fun.id], note: 'An app’s note' })]);
  const cardPut = await fetch(`${url}${address}`, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', apikey: key, Authorization: `Bearer ${key}` }, body: JPEG });
  await cardPut.arrayBuffer().catch(() => null);
  stored.originals.push(`${reader.id}/${picture}/original.jpg`);
  const cardTold = await fn(asCard, 'capture', { action: 'uploaded', id: picture });
  const pictureRead = await until(() => itemOf(me, picture), (row) => row?.status === 'ready' || row?.status === 'failed', READY_MS);
  const pictureRow = (await rest(me, `items?select=context_note,card_device_id&id=eq.${picture}`))[0];
  check(appUploaded.status === 403 && appSettle.status === 403 && pictureRow?.context_note === null, `beside the card token the app can neither say the file is there nor settle the picture (${appUploaded.status}, ${appSettle.status})`);
  check(cardPut.ok && cardTold.status === 200 && pictureRead?.status === 'ready', `the card puts the file at its address and says so, and the picture is read (${cardPut.status}, ${cardTold.status}, ${pictureRead?.status})`);
  appReads.add(picture);
  const [appPicture, readPicture] = await Promise.all([ask(appNow, `/rest/v1/items?select=id,card_device_id&id=eq.${picture}`), tool(appToken, 'get_item', { ids: [picture] })]);
  counted += 1;
  check(rows(appPicture)?.length === 1 && readPicture.data.items?.length === 1 && !readPicture.text.includes(pictureRow?.card_device_id ?? 'no mark') && !/card_device_id|thumb\.jpg|original\.jpg/.test(readPicture.text), 'once read it is: get_item gives it without the phone it came from or its files');
  if (rows(appPicture)?.[0]?.card_device_id === pictureRow?.card_device_id) note('at the Data API the app reads the mark of the phone whose card made the picture (accepted: it names a row the app cannot read, and opens nothing)');

  // Every action and field M14 and M15 added, sent with the app's own token, and with a card token beside it.
  const before4c = await Promise.all([saveRow(lecture), saveRow(board), saveRow(guideId), rest(me, 'items?select=id')]);
  const m14m15 = [
    { action: 'combine', id: randomUUID(), item_ids: [mine], into: lecture, at_seconds: [7] },
    { action: 'combine', id: randomUUID(), item_ids: [mine], into: guideId },
    { action: 'relation', op: 'undo', kind: 'combined', item_id: lecture, other_ids: [board] },
    { action: 'apart', item_ids: [board, joining] },
    { action: 'create', id: randomUUID(), captured_at: new Date().toISOString(), timezone, type: 'note', text: 'An app’s note that joins.', joins: lecture },
    { action: 'record_start', id: randomUUID(), captured_at: new Date().toISOString(), timezone, title: 'An app’s voice note', joins: guideId },
    pictureBody(randomUUID()),
    { action: 'uploaded', id: picture },
    { action: 'share_settle', id: picture, area_ids: [school.id], note: 'An app’s note' },
    { action: 'retranscribe', id: lecture },
  ];
  const refusedPlain = await Promise.all(m14m15.map((body) => fn(appNow, 'capture', body)));
  const refusedBeside = await Promise.all(m14m15.map((body) => fn(appAndCard, 'capture', body)));
  const after4c = await Promise.all([saveRow(lecture), saveRow(board), saveRow(guideId), rest(me, 'items?select=id')]);
  check(
    [...refusedPlain, ...refusedBeside].every((answer) => answer.status === 403),
    `capture refuses the app combine into a recording and into a save, Undo of a page, apart, joins, a voice note that joins, the card’s picture, uploaded, share_settle and retranscribe, with or without a card token (${[...refusedPlain, ...refusedBeside].map((answer) => answer.status).join(', ')})`,
  );
  check(
    JSON.stringify(after4c[0]?.view_data?.attached) === JSON.stringify(before4c[0]?.view_data?.attached) && after4c[0]?.rewriting === false && after4c[1]?.hidden_in_areas === true && (after4c[2]?.article?.pages ?? []).length === 3 && after4c[3].length === before4c[3].length,
    'and nothing moved: the recording has what it had, the photo is still its, the save still has three pages, and no save was made',
  );
  // Scribe may have made an Area for the lecture or the picture (the stand-in files by what a save says). From here on
  // the person's Areas are these.
  const areaNames = (await rest(me, 'areas?select=name&deleted_at=is.null&order=sort.asc')).map((area) => area.name);
  const appAreasNow = await ask(appNow, '/rest/v1/areas?select=name&order=sort.asc');
  check(areaNames.slice(0, 2).join() === 'Fun,School' && rows(appAreasNow)?.map((area) => area.name).join() === areaNames.join(), `the app reads the person’s Areas as they now are (${areaNames.join(', ')})`);
  const appSavesNow = await ask(appNow, '/rest/v1/items?select=id');
  check(rows(appSavesNow)?.length === appReads.size && appSavesNow.body.every((row) => appReads.has(row.id)), `in all, the app now reads ${appReads.size} saves: those above, the recording and the card’s picture (${rows(appSavesNow)?.length})`);

  // ---------------------------------------------------------------- 5. the day's limit
  console.log(`\n5. The day's ${CALLS_PER_DAY} calls`);
  const day = (await usageOf(reader.id))[0]?.day;
  const capturesBefore = (await usageOf(reader.id))[0]?.captures;
  await must(`/rest/v1/usage_daily?user_id=eq.${reader.id}&day=eq.${day}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ mcp_calls: CALLS_PER_DAY - 1 }) });
  const last = await tool(appToken, 'list_areas', {});
  check(!last.isError && last.data.areas?.length === areaNames.length, `call ${CALLS_PER_DAY} of the day is answered`);
  const over = await tool(appToken, 'search_saves', { query: 'spare key neighbours' }, '2026');
  check(over.isError && over.said.includes('limit') && !over.said.includes('lighthouse') && !over.text.includes(mine), 'the next one is refused in a sentence, with nothing of the person’s in it');
  const again = await tool(appToken, 'get_item', { ids: [mine] });
  check(again.isError && !again.text.includes('lighthouse'), 'and so is the one after');
  const atLimit = await usageOf(reader.id);
  check(atLimit.length === 1 && atLimit[0].mcp_calls === CALLS_PER_DAY, `the day stands at ${CALLS_PER_DAY} (${atLimit[0]?.mcp_calls})`);
  check(atLimit[0].captures === capturesBefore && capturesBefore >= 1, `and the day’s captures were not touched (${atLimit[0]?.captures})`);
  const otherDay = await usageOf(other.id);
  check(otherDay.every((row) => row.mcp_calls === 0), 'the other person’s day is their own');
  const listedAtLimit = await mcp(appToken, 'tools/list', {});
  check(listedAtLimit.status === 200 && (listedAtLimit.message?.result?.tools ?? []).length === 4, 'the app can still ask what the tools are');

  // ---------------------------------------------------------------- 6. removing the app
  console.log('\n6. The person removes the app');
  await must(`/rest/v1/usage_daily?user_id=eq.${reader.id}&day=eq.${day}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ mcp_calls: 0 }) });
  const before = await tool(appToken, 'list_areas', {});
  check(!before.isError && before.data.areas?.length === areaNames.length, 'the app works until then');
  const manage = await page.signIn(reader.email, reader.password);
  if (!manage.ok) throw new Error('the page could not sign in');
  const connected = await page.apps(manage.accessToken);
  check(connected.ok && connected.apps.length === 1 && connected.apps[0].clientId === clientId && connected.apps[0].name === `Acceptance ${run}`, 'the page lists it under Connected apps, by name');
  const removed = await page.remove(manage.accessToken, clientId);
  check(removed.ok === true, 'Remove is taken');
  const afterRemove = await page.apps(manage.accessToken);
  check(afterRemove.ok && afterRemove.apps.length === 0, 'and the list is empty');
  await page.signOut(manage.accessToken);
  const cut = await mcp(appToken, 'tools/call', { name: 'list_areas', arguments: {} });
  check(cut.status === 401 && !cut.text.includes('Fun'), `the app’s next request is refused (${cut.status})`);
  const deadRefresh = await exchange({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId });
  check(!deadRefresh.ok, `and its refresh token is dead (${deadRefresh.status})`);
  check((await callsOf(reader.id)) === 1, 'the refused request was not counted');
  // The removed app still holds a token that is in date for up to an hour, and the Data API never asks Auth about a
  // session. The policies do: with its session gone, that token reads nothing.
  const removedApp = { headers: { apikey: key, Authorization: `Bearer ${appToken}` } };
  const afterTables = await Promise.all(['items', 'item_areas', 'areas', 'places', 'actionables', 'reminders', 'item_chunks', ...CLOSED].map((table) => ask(removedApp, `/rest/v1/${table}?select=*&limit=5`)));
  const afterSearch = await ask(removedApp, '/rest/v1/rpc/hybrid_search', { method: 'POST', body: JSON.stringify({ query_text: 'spare key neighbours', query_embedding: null }) });
  const afterFile = await fetch(`${url}/storage/v1/object/authenticated/originals/${filePath}`, { headers: removedApp.headers });
  await afterFile.body?.cancel();
  const afterKind = await ask(removedApp, '/rest/v1/rpc/caller_kind', { method: 'POST', body: '{}' });
  check(afterTables.every((answer) => !answer.ok || (Array.isArray(answer.body) && answer.body.length === 0)), `after Remove, the token the app still holds reads no row in any table at the Data API (${afterTables.filter((answer) => answer.ok && answer.body.length > 0).length} tables answered with rows)`);
  check((!afterSearch.ok || afterSearch.body.length === 0) && !afterFile.ok && (!afterKind.ok || afterKind.body === 'app_gone'), `finds nothing by searching, opens no file, and is known as a removed app (${afterSearch.status}, ${afterFile.status}, ${JSON.stringify(afterKind.body)?.slice(0, 12)})`);
  const stillMe = await ask(me, '/rest/v1/areas?select=name&deleted_at=is.null');
  check(stillMe.ok && stillMe.body.length === areaNames.length, 'the person’s own session is untouched');

  // ---------------------------------------------------------------- 7. a token without the claim
  console.log('\n7. An app’s session, and the person signing out everywhere');
  const fifth = await authorize(clientId, REDIRECT);
  const fifthRequest = readRequest(fifth.location ? new URL(fifth.location).search : '');
  const backIn = await page.signIn(reader.email, reader.password);
  const fifthShown = fifthRequest.view === 'consent' && backIn.ok ? await page.authorization(fifthRequest.authorizationId, backIn.accessToken) : null;
  check(fifthShown?.ok === true && fifthShown.model.kind === 'ask', 'after Remove, connecting the same app again is a question again');
  const reapproved = fifthShown?.ok && fifthShown.model.kind === 'ask' ? await page.decide(fifthRequest.authorizationId, backIn.accessToken, 'approve', fifthShown.model.redirectUri) : null;
  if (backIn.ok) await page.signOut(backIn.accessToken);
  const regranted = reapproved?.ok ? await exchange({ grant_type: 'authorization_code', code: new URL(reapproved.url).searchParams.get('code'), client_id: clientId, redirect_uri: REDIRECT, code_verifier: fifth.verifier, resource: MCP }, false) : null;
  check(regranted?.ok === true, `and the app has a token again (${regranted?.status ?? 'no answer'})`);
  if (!regranted?.ok) throw new Error('the app could not be connected again');
  const secondToken = regranted.body.access_token;
  const secondApp = { headers: { apikey: key, Authorization: `Bearer ${secondToken}` } };
  const worksAgain = await ask(secondApp, '/rest/v1/areas?select=name');
  check(worksAgain.ok && worksAgain.body.length === areaNames.length, 'which reads the person’s Areas');

  // The review's forgery: the app's real session in a token that lacks `client_id`. Only the project's own signing
  // secret can make one, so this is tried on the local stack, whose secret the Supabase CLI hands out.
  const jwtSecret = local ? JSON.parse(execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).replace(/^[^{]*/, '')).JWT_SECRET : null;
  if (!jwtSecret) {
    note(local ? 'the local stack gave no signing secret, so no token without the claim could be made' : 'a token without the claim cannot be made for the hosted project (its signing key is Auth’s alone); the local run and the database tests cover it');
  } else {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const claims = { ...claimsOf(secondToken), exp: Math.floor(Date.now() / 1000) + 600 };
    delete claims.client_id;
    delete claims.scope;
    const head = part({ alg: 'HS256', typ: 'JWT' });
    const body = part(claims);
    const forged = `${head}.${body}.${createHmac('sha256', jwtSecret).update(`${head}.${body}`).digest('base64url')}`;
    const bare = { headers: { apikey: key, Authorization: `Bearer ${forged}` } };
    const accepted = await ask(bare, '/auth/v1/user');
    if (!accepted.ok) {
      note(`the local Auth does not take a token signed with the stack's secret (${accepted.status}), so the forgery could not be tried here; the database tests cover it`);
    } else {
      const plantedId = randomUUID();
      const [bareKind, bareChat, bareCapture, bareLeave, bareWrite, bareInsert, bareFacts, bareItems, bareMcp] = await Promise.all([
        ask(bare, '/rest/v1/rpc/caller_kind', { method: 'POST', body: '{}' }),
        fn(bare, 'chat', { action: 'suggest' }),
        captureNote(bare, plantedId, 'Planted with a token that has no client_id.'),
        fn(bare, 'account', { action: 'leave' }),
        ask(bare, `/rest/v1/areas?id=eq.${fun.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ name: 'Renamed' }) }),
        ask(bare, '/rest/v1/areas', { method: 'POST', headers: back, body: JSON.stringify({ name: 'Planted', emoji: '🌱', sort: 9, created_by: 'user' }) }),
        ask(bare, '/rest/v1/memory_facts?select=id'),
        ask(bare, '/rest/v1/items?select=id'),
        mcp(forged, 'tools/list'),
      ]);
      const bareFile = await fetch(`${url}/storage/v1/object/authenticated/originals/${filePath}`, { headers: bare.headers });
      await bareFile.body?.cancel();
      check(bareKind.body === 'app', `Auth takes a token of the app’s session that has no client_id as the person; the database knows it for an app (${JSON.stringify(bareKind.body)})`);
      check(bareChat.status === 403 && bareCapture.status === 403 && bareLeave.status === 403, `chat, capture and account refuse it (${bareChat.status}, ${bareCapture.status}, ${bareLeave.status})`);
      check(!changed(bareWrite) && !changed(bareInsert) && rows(bareFacts)?.length === 0 && !bareFile.ok && rows(bareItems)?.length === appReads.size && bareMcp.status === 401, `it changes nothing, reads no memory and no file, reads only what an app reads, and mcp does not serve it (${bareWrite.status}, ${bareInsert.status}, ${bareFile.status}, ${bareMcp.status})`);
      const stampAfter = (await must(`/rest/v1/profiles?select=delete_requested_at&id=eq.${reader.id}`))[0]?.delete_requested_at ?? null;
      const areasAfter = await rest(me, 'areas?select=name&deleted_at=is.null&order=sort.asc');
      check((await itemOf(me, plantedId)) === null && stampAfter === null && areasAfter.map((area) => area.name).join() === areaNames.join(), 'nothing was saved, renamed or asked to be deleted');
    }
  }

  // The person signs out everywhere, from the Scribe app.
  const everywhere = await ask(me, '/auth/v1/logout?scope=global', { method: 'POST' });
  check(everywhere.ok, `the person signs out everywhere (${everywhere.status})`);
  const appAfterSignOut = await Promise.all(['items', 'areas', 'reminders', 'item_chunks'].map((table) => ask(secondApp, `/rest/v1/${table}?select=*&limit=5`)));
  const mcpAfterSignOut = await mcp(secondToken, 'tools/list');
  const appSessionGone = appAfterSignOut.every((answer) => !answer.ok || (Array.isArray(answer.body) && answer.body.length === 0));
  if (mcpAfterSignOut.status === 401) check(appSessionGone, `that ends the app’s session too: mcp refuses its token (${mcpAfterSignOut.status}) and it reads nothing at the Data API`);
  else note(`Auth keeps a connected app’s session when the person signs out everywhere (mcp answers ${mcpAfterSignOut.status}); the app is removed on the page, under Connected apps`);
  // Their own token is in date for a while yet. It must not turn into an empty library: the app would show nothing
  // until it noticed. It reads as before until it expires.
  const meAfterSignOut = await ask(me, '/rest/v1/areas?select=name&deleted_at=is.null');
  const kindAfterSignOut = await ask(me, '/rest/v1/rpc/caller_kind', { method: 'POST', body: '{}' });
  check(meAfterSignOut.ok && meAfterSignOut.body.length === areaNames.length && kindAfterSignOut.body === 'person', `the person’s own token, still in date, reads their library as before (${meAfterSignOut.status}, ${JSON.stringify(kindAfterSignOut.body)})`);
} finally {
  // Everything made here goes, however the run ended.
  if (client?.client_id) await server(`/auth/v1/admin/oauth/clients/${client.client_id}`, { method: 'DELETE' }).catch(() => {});
  for (const [bucket, paths] of Object.entries(stored)) if (paths.length > 0) await server(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: JSON.stringify({ prefixes: paths }) }).catch(() => {});
  await removeAccount(reader).catch(() => {});
  await removeAccount(other).catch(() => {});
}

console.log(`\n${seconds(Date.now() - startedAt)} in all.`);
if (failures.length > 0) {
  console.error(`FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M16 acceptance checks.');
