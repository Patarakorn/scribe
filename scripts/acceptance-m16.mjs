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
//   * the app's token changes nothing through the Data API, sees no table the tools do not read,
//     reaches no file, and is refused by `chat`, `capture`, `account` and Auth's own routes;
//   * the day's 300 calls: the 300th is answered, the next is refused, and the app cannot move
//     the counter;
//   * removing the app on the page stops it at the next request, and its refresh token is dead.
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
import { execFile } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { createConnect, readRequest } from '../connect/oauth/consent/connect-logic.js';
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
/** The tables the tools read. Every other table in `public` is closed to a connected app. */
const CLOSED = ['conversations', 'messages', 'memory_facts', 'goals', 'item_goals', 'corrections', 'devices', 'job_log', 'usage_daily', 'recording_segments', 'recording_notes', 'item_relations', 'reminder_areas'];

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
async function authorize(clientId, redirectUri, withKey = true) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(12).toString('base64url');
  const query = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: MCP });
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
  if (secondShown?.ok && secondShown.model.kind === 'go') {
    const direct = new URL(secondShown.model.url);
    check(`${direct.origin}${direct.pathname}` === REDIRECT && direct.searchParams.get('state') === second.state, 'an app the person approved before is sent straight back, to the same address');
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
  const readable = await ask(app, '/rest/v1/items?select=id,user_id');
  check(readable.ok && readable.body.length >= 1 && readable.body.every((row) => row.user_id === reader.id), 'at the Data API it reads the person’s own saves and nobody else’s');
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
    rest(me, 'areas?select=name&order=sort.asc'),
    rest(me, `items?select=id,deleted_at&id=eq.${mine}`),
    rest(me, 'reminders?select=id,status'),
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
  const moved = await ask(app, '/rest/v1/rpc/claim_mcp_call', { method: 'POST', body: JSON.stringify({ p_user_id: reader.id, p_day: afterTools[0]?.day, p_limit: 1_000_000 }) });
  const zeroed = await ask(app, `/rest/v1/usage_daily?user_id=eq.${reader.id}`, { method: 'PATCH', headers: back, body: JSON.stringify({ mcp_calls: 0 }) });
  const advance = JSON.stringify({ p_id: reminder.id, p_next: '2030-01-16', p_completion: randomUUID() });
  const advanced = await ask(app, '/rest/v1/rpc/advance_reminder', { method: 'POST', body: advance });
  check(!moved.ok && !changed(zeroed) && (await callsOf(reader.id)) === counted, `it cannot move the day’s counter (${moved.status}, ${zeroed.status})`);
  const dueAfter = await rest(me, 'reminders?select=id,due_date');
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

  // ---------------------------------------------------------------- 5. the day's limit
  console.log(`\n5. The day's ${CALLS_PER_DAY} calls`);
  const day = (await usageOf(reader.id))[0]?.day;
  await must(`/rest/v1/usage_daily?user_id=eq.${reader.id}&day=eq.${day}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ mcp_calls: CALLS_PER_DAY - 1 }) });
  const last = await tool(appToken, 'list_areas', {});
  check(!last.isError && last.data.areas?.length === 2, `call ${CALLS_PER_DAY} of the day is answered`);
  const over = await tool(appToken, 'search_saves', { query: 'spare key neighbours' }, '2026');
  check(over.isError && over.said.includes('limit') && !over.said.includes('lighthouse') && !over.text.includes(mine), 'the next one is refused in a sentence, with nothing of the person’s in it');
  const again = await tool(appToken, 'get_item', { ids: [mine] });
  check(again.isError && !again.text.includes('lighthouse'), 'and so is the one after');
  const atLimit = await usageOf(reader.id);
  check(atLimit.length === 1 && atLimit[0].mcp_calls === CALLS_PER_DAY, `the day stands at ${CALLS_PER_DAY} (${atLimit[0]?.mcp_calls})`);
  check(atLimit[0].captures === 1, `and the day’s captures were not touched (${atLimit[0]?.captures})`);
  const otherDay = await usageOf(other.id);
  check(otherDay.every((row) => row.mcp_calls === 0), 'the other person’s day is their own');
  const listedAtLimit = await mcp(appToken, 'tools/list', {});
  check(listedAtLimit.status === 200 && (listedAtLimit.message?.result?.tools ?? []).length === 4, 'the app can still ask what the tools are');

  // ---------------------------------------------------------------- 6. removing the app
  console.log('\n6. The person removes the app');
  await must(`/rest/v1/usage_daily?user_id=eq.${reader.id}&day=eq.${day}`, { method: 'PATCH', headers: quietly, body: JSON.stringify({ mcp_calls: 0 }) });
  const before = await tool(appToken, 'list_areas', {});
  check(!before.isError && before.data.areas?.length === 2, 'the app works until then');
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
  const straight = await ask({ headers: { apikey: key, Authorization: `Bearer ${appToken}` } }, '/rest/v1/areas?select=name');
  // Auth's tokens are not checked against the session at the Data API. The policies are what holds there.
  if (straight.ok && straight.body.length > 0) note(`known limit: until it expires (within the hour), the removed app's token can still read the eight tables straight from the Data API (${straight.status}). It changes nothing there either.`);
  else check(true, `the removed token reads nothing at the Data API either (${straight.status})`);
  const stillMe = await ask(me, '/rest/v1/areas?select=name');
  check(stillMe.ok && stillMe.body.length === 2, 'the person’s own session is untouched');
} finally {
  // Everything made here goes, however the run ended.
  if (client?.client_id) await server(`/auth/v1/admin/oauth/clients/${client.client_id}`, { method: 'DELETE' }).catch(() => {});
  await removeAccount(reader).catch(() => {});
  await removeAccount(other).catch(() => {});
}

console.log(`\n${seconds(Date.now() - startedAt)} in all.`);
if (failures.length > 0) {
  console.error(`FAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
  process.exit(1);
}
console.log('PASSED: M16 acceptance checks.');
