// Serves the page where a person approves an app (connect/) against the LOCAL stack, at the
// address the local Auth sends a browser to (auth.site_url in supabase/config.jsonc).
//
//   node scripts/connect-local.mjs            serve at http://127.0.0.1:3000 until stopped
//   node scripts/connect-local.mjs --check    serve, walk the page in headless Chrome, and stop
//   node scripts/connect-local.mjs --check --shots <folder>    the same, keeping pictures of each step
//
// The files are served as they are, with three things put in place of the hosted values, in
// memory only: the page's two settings (config.js), and the project's address in the two content
// security policies (the header from connect/_headers and the one in index.html). So what is
// walked here is the page that will be hosted, headers included.
//
// `--check` is the page's own acceptance run. It makes one account and one registered app, opens
// a real request to connect in Chrome, and checks what only a browser can show: that the page's
// policy lets its own scripts run and nothing else, that a wrong password is told as that, that
// the request names the app, the address and the account, that nothing is kept in the browser
// and the password is in no address, that Allow lands on the app's address with a code the app
// can use, that an app allowed before is asked about again and nothing leaves until the person
// taps, that a request for more than Scribe gives has no Allow, that the page will not open
// inside another site's frame, and that Remove cuts the app off. It needs the local functions too (`npm run functions:local`), and Chrome: CHROME_PATH, or
// one of the usual places. Local only: it refuses any address that is not this machine.
import { Buffer } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { WORDS } from '../connect/oauth/consent/connect-logic.js';
import { assertLocal, localStack } from './local-stack.mjs';

const root = fileURLToPath(new URL('../connect/', import.meta.url));
const HOSTED = 'https://thasvikhncxkztmxtqgd.supabase.co';
const PORT = 3000;
const PAGE = `http://127.0.0.1:${PORT}/oauth/consent`;
const CALLBACK_PORT = 53682;
const REDIRECT = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
/** The only files there are. A path that is not one of these is not served. */
const FILES = {
  '/oauth/consent': ['oauth/consent/index.html', 'text/html; charset=utf-8'],
  '/oauth/consent/': ['oauth/consent/index.html', 'text/html; charset=utf-8'],
  '/oauth/consent/connect.css': ['oauth/consent/connect.css', 'text/css; charset=utf-8'],
  '/oauth/consent/connect.js': ['oauth/consent/connect.js', 'text/javascript; charset=utf-8'],
  '/oauth/consent/connect-logic.js': ['oauth/consent/connect-logic.js', 'text/javascript; charset=utf-8'],
  '/oauth/consent/config.js': ['oauth/consent/config.js', 'text/javascript; charset=utf-8'],
};

const { url, publishableKey: key, secretKey: secret } = localStack();
assertLocal(url);

/** The headers of connect/_headers, as the host will send them. */
function pageHeaders() {
  const headers = {};
  for (const line of readFileSync(`${root}_headers`, 'utf8').split('\n')) {
    const match = line.match(/^\s+([A-Za-z-]+):\s*(.+)$/);
    if (match) headers[match[1]] = match[2].replaceAll(HOSTED, url);
  }
  return headers;
}

/** One of the page's files, with the local values in place of the hosted ones. `headers` are sent with it. */
function answer(request, response, headers) {
  const file = FILES[new URL(request.url ?? '/', PAGE).pathname];
  if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) {
    response.writeHead(file ? 405 : 404, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
    return response.end(file ? 'Method not allowed' : 'Not found');
  }
  let body = readFileSync(root + file[0], 'utf8');
  if (file[0].endsWith('config.js')) body = `export const CONFIG = ${JSON.stringify({ supabaseUrl: url, publishableKey: key })};\n`;
  if (file[0].endsWith('index.html')) body = body.replaceAll(HOSTED, url);
  response.writeHead(200, { 'Content-Type': file[1], ...headers });
  response.end(request.method === 'HEAD' ? undefined : body);
}

function serve() {
  const headers = pageHeaders();
  const server = createServer((request, response) => answer(request, response, headers));
  return new Promise((resolve, reject) => {
    server.once('error', (error) => reject(new Error(error.code === 'EADDRINUSE' ? `Port ${PORT} is taken. The local Auth sends browsers there, so the page has to be served on it.` : String(error.message))));
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

if (!process.argv.includes('--check')) {
  await serve();
  console.log(`The page is at ${PAGE} (the apps a person connected), against the local stack at ${url}.`);
  console.log('A request to connect arrives there from Auth with ?authorization_id=…');
  console.log('Stop with Ctrl-C.');
} else {
  process.exit(await walk());
}

// ------------------------------------------------------------------ the walk in Chrome
function chromePath() {
  const places = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return places.find((place) => place && existsSync(place)) ?? null;
}

/** Chrome with nothing in it, and a way to talk to it. */
async function openChrome(path) {
  const profile = mkdtempSync(join(tmpdir(), 'scribe-connect-'));
  const flags = ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--no-proxy-server', '--window-size=420,820'];
  // Chrome will not start its sandbox as root, which is what a container runs as.
  if (process.platform === 'linux' && process.getuid?.() === 0) flags.push('--no-sandbox');
  const chrome = spawn(path, [...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let said = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 30_000);
    chrome.stderr.on('data', (chunk) => {
      said += chunk;
      const match = said.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.once('exit', () => reject(new Error('Chrome stopped before it could be used')));
  });
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error('could not reach Chrome')), { once: true });
  });
  let nextId = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && waiting.has(message.id)) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return {
    send,
    listen: (listener) => listeners.add(listener),
    close: async () => {
      await send('Browser.close').catch(() => {});
      await new Promise((resolve) => (chrome.exitCode === null ? chrome.once('exit', resolve) : resolve()));
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

async function walk() {
  const path = chromePath();
  if (!path) {
    console.error('Chrome was not found. Set CHROME_PATH to it and run this again.');
    return 2;
  }
  const shotsAt = process.argv.indexOf('--shots');
  const shots = shotsAt > 0 ? process.argv[shotsAt + 1] : null;
  if (shots) mkdirSync(shots, { recursive: true });
  const failures = [];
  const check = (ok, label) => {
    console.log(`${ok ? '  ok  ' : '  FAIL'} ${label}`);
    if (!ok) failures.push(label);
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const admin = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
  const run = Date.now().toString(36);
  const email = `m16-page-${run}@scribe.test`;
  const password = randomBytes(24).toString('base64url');
  const appName = `Page walk ${run}`;

  const server = await serve();
  // Where the made-up app lives: it takes the browser back. It is also "another site" that tries to put the page in
  // a frame, and a host that sends none of the page's headers, where the page has to refuse a frame by itself.
  const arrivals = [];
  const callback = createServer((request, response) => {
    const at = new URL(request.url ?? '/', REDIRECT);
    if (at.pathname.startsWith('/oauth/consent')) return answer(request, response, {});
    if (at.pathname === '/callback') arrivals.push(at);
    const frame = at.pathname === '/frame' ? PAGE : at.pathname === '/frame-bare' ? '/oauth/consent' : null;
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(frame ? `<!doctype html><title>Another site</title><iframe id="inner" src="${frame}" width="400" height="600"></iframe>` : '<!doctype html><title>The app</title><p id="arrived">Back in the app.</p>');
  });
  await new Promise((resolve, reject) => callback.once('error', reject).listen(CALLBACK_PORT, '127.0.0.1', resolve));

  let chrome = null;
  let user = null;
  let client = null;
  try {
    const made = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }) });
    if (!made.ok) throw new Error(`could not make the account (${made.status})`);
    user = await made.json();
    const registered = await fetch(`${url}/auth/v1/admin/oauth/clients`, { method: 'POST', headers: admin, body: JSON.stringify({ client_name: appName, redirect_uris: [REDIRECT], client_type: 'public', token_endpoint_auth_method: 'none' }) });
    if (!registered.ok) throw new Error(`could not register the app (${registered.status}): is Auth's OAuth server on?`);
    client = await registered.json();
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(12).toString('base64url');
    const resource = `${url}/functions/v1/mcp`;
    const query = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource });
    const started = await fetch(`${url}/auth/v1/oauth/authorize?${query}`, { redirect: 'manual' });
    await started.body?.cancel();
    const landing = started.headers.get('location') ?? '';
    check(landing.startsWith(`${PAGE}?authorization_id=`), 'Auth sends the browser to this page');

    chrome = await openChrome(path);
    const { targetId } = await chrome.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await chrome.send('Target.attachToTarget', { targetId, flatten: true });
    const tab = (method, params) => chrome.send(method, params, sessionId);
    const complaints = [];
    const documents = [];
    const requests = [];
    chrome.listen((message) => {
      if (message.method === 'Log.entryAdded' && ['error', 'warning'].includes(message.params.entry.level)) complaints.push(message.params.entry.text);
      if (message.method === 'Runtime.exceptionThrown') complaints.push(message.params.exceptionDetails.text);
      if (message.method === 'Network.responseReceived' && message.params.type === 'Document') documents.push(message.params.response);
      if (message.method === 'Network.requestWillBeSent') requests.push(message.params.request);
    });
    await Promise.all([tab('Page.enable'), tab('Runtime.enable'), tab('Log.enable'), tab('Network.enable')]);
    const evaluate = async (expression) => (await tab('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
    const until = async (expression, budget = 10_000) => {
      const startedAt = Date.now();
      for (;;) {
        const value = await evaluate(expression).catch(() => false);
        if (value || Date.now() - startedAt > budget) return value;
        await sleep(100);
      }
    };
    const shot = async (name) => {
      if (!shots) return;
      const { data } = await tab('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    };
    const visible = (id) => `(() => { const el = document.getElementById(${JSON.stringify(id)}); return Boolean(el) && !el.hidden; })()`;
    const text = (id) => `(document.getElementById(${JSON.stringify(id)})?.textContent ?? '')`;
    const signIn = (address, secretWord) =>
      evaluate(`(() => { document.getElementById('email').value = ${JSON.stringify(address)}; document.getElementById('password').value = ${JSON.stringify(secretWord)}; document.getElementById('sign-in').requestSubmit(); return true; })()`);

    // ---------------------------------------------------------------- a request to connect
    console.log('\n1. A request to connect, in the browser');
    await tab('Page.navigate', { url: landing });
    check(await until(visible('sign-in')), 'the page starts and asks the person to sign in');
    const first = documents.find((entry) => entry.url.startsWith(PAGE));
    const sent = Object.fromEntries(Object.entries(first?.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
    check(
      /frame-ancestors 'none'/.test(sent['content-security-policy'] ?? '') &&
        sent['x-frame-options'] === 'DENY' &&
        sent['cross-origin-opener-policy'] === 'same-origin' &&
        sent['referrer-policy'] === 'no-referrer' &&
        sent['cache-control'] === 'no-store' &&
        sent['x-content-type-options'] === 'nosniff',
      'it arrives with the headers of connect/_headers',
    );
    check(complaints.length === 0, `its policy lets its own script and style run, with nothing refused (${complaints.length} complaint${complaints.length === 1 ? '' : 's'})`);
    check((await evaluate(text('sign-in-lead'))) === WORDS.signInFirst && (await evaluate('document.title')) === WORDS.title, 'in the words of the logic file');
    await shot('1-sign-in');
    await signIn(email, `${password}x`);
    check(await until(`${text('status')} === ${JSON.stringify(WORDS.wrong)}`), 'a wrong password is told as that');
    check((await evaluate("document.getElementById('password').value")) === '', 'and the password field is emptied');
    await signIn(email, password);
    check(await until(visible('consent')), 'the right one shows the request');
    const asks = await evaluate(text('consent-asks'));
    const returns = await evaluate(text('consent-returns'));
    const account = await evaluate(text('consent-account'));
    check(asks === WORDS.asks(appName) && returns === WORDS.returnsTo(`this computer (127.0.0.1:${CALLBACK_PORT})`) && account === WORDS.signedInAs(email), 'which names the app, where the person is sent back to, and whose account it is');
    await shot('2-request');
    const kept = await evaluate('JSON.stringify([localStorage.length, sessionStorage.length, document.cookie, location.href])');
    const [inLocal, inSession, cookies, href] = JSON.parse(kept);
    check(inLocal === 0 && inSession === 0 && cookies === '', 'nothing is kept in the browser: no storage, no cookie');
    check(href === landing && !requests.some((entry) => entry.url.includes(encodeURIComponent(password)) || entry.url.includes(password)), 'the address did not change, and the password is in no address');
    const outside = requests.map((entry) => new URL(entry.url).origin).filter((origin) => origin !== new URL(PAGE).origin && origin !== url && origin !== 'null');
    check(outside.length === 0, `the page asked nothing of any other site (${[...new Set(outside)].join(', ') || 'none'})`);
    const inMarkup = await evaluate("document.querySelectorAll('input[name]').length");
    check(inMarkup === 0, 'the fields have no name, so the form could not carry them in an address');

    await evaluate("document.getElementById('allow').click()");
    check(await until("Boolean(document.getElementById('arrived'))"), 'Allow takes the browser to the app’s own address');
    const arrival = arrivals[0];
    check(arrivals.length === 1 && arrival?.searchParams.get('state') === state && Boolean(arrival?.searchParams.get('code')), 'with a code and the app’s own state, once');
    const exchanged = await fetch(`${url}/auth/v1/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: arrival?.searchParams.get('code') ?? '', client_id: client.client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource }),
    });
    const tokens = await exchanged.json().catch(() => null);
    check(exchanged.ok && typeof tokens?.access_token === 'string', `the app exchanges the code for its token (${exchanged.status})`);
    const call = () =>
      fetch(resource, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', Authorization: `Bearer ${tokens?.access_token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
    const served = await call();
    await served.body?.cancel();
    check(served.status === 200, `and is served by mcp (${served.status})`);

    // ---------------------------------------------------------------- the same app, a second time
    console.log('\n2. An app the person allowed before');
    /** A new request from the same app, as Auth sends the browser to the page with it. */
    const another = async (more = {}) => {
      const again = { verifier: randomBytes(32).toString('base64url'), state: randomBytes(12).toString('base64url') };
      const params = new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, state: again.state, code_challenge: createHash('sha256').update(again.verifier).digest('base64url'), code_challenge_method: 'S256', resource, ...more });
      const sentOn = await fetch(`${url}/auth/v1/oauth/authorize?${params}`, { redirect: 'manual' });
      await sentOn.body?.cancel();
      return { ...again, landing: sentOn.headers.get('location') ?? '' };
    };
    const where = `this computer (127.0.0.1:${CALLBACK_PORT})`;
    const second = await another();
    await tab('Page.navigate', { url: second.landing });
    await until(visible('sign-in'));
    await signIn(email, password);
    check(await until(visible('consent')), 'the page does not send the browser on by itself: it shows a question');
    check((await evaluate(text('consent-asks'))) === WORDS.again(where), 'which says the app was allowed before and where continuing leads');
    check((await evaluate(text('allow'))) === WORDS.goOn && (await evaluate(text('deny'))) === WORDS.cancel, 'with Continue and Cancel');
    await sleep(1500);
    check(arrivals.length === 1 && (await evaluate('location.href')) === second.landing, 'and nothing is sent to the app while the person has not tapped');
    await shot('2b-allowed-before');
    await evaluate("document.getElementById('deny').click()");
    check(await until(`${text('status')} === ${JSON.stringify(WORDS.stopped)}`), 'Cancel stops there and says so');
    await sleep(500);
    check(arrivals.length === 1 && !(await evaluate(visible('consent'))), 'with nothing sent to the app, and the buttons gone');
    const third = await another();
    await tab('Page.navigate', { url: third.landing });
    await until(visible('sign-in'));
    await signIn(email, password);
    await until(visible('consent'));
    await evaluate("document.getElementById('allow').click()");
    check(await until("Boolean(document.getElementById('arrived'))"), 'Continue takes the browser to the app’s own address');
    const back = arrivals[1];
    check(arrivals.length === 2 && back?.searchParams.get('state') === third.state && Boolean(back?.searchParams.get('code')), 'with a code and the app’s own state, once');

    console.log('\n3. A request for more than Scribe gives');
    const greedy = await another({ scope: 'openid email profile phone' });
    await tab('Page.navigate', { url: greedy.landing });
    await until(visible('sign-in'));
    await signIn(email, password);
    check(await until(visible('consent')), 'the page shows the request');
    check((await evaluate(text('consent-asks'))) === WORDS.tooMuch(appName, 'a sign-in token, your name and picture, your phone number'), 'and says in plain words what the app asked for beyond reading');
    check((await evaluate("document.getElementById('allow').hidden")) === true && (await evaluate(text('deny'))) === WORDS.back, 'there is no Allow, only the way back');
    await shot('2c-asks-too-much');
    await evaluate("document.getElementById('deny').click()");
    check(await until("Boolean(document.getElementById('arrived'))"), 'which takes the browser back to the app');
    const turned = arrivals[2];
    check(arrivals.length === 3 && turned?.searchParams.get('error') === 'access_denied' && turned?.searchParams.get('code') === null, 'with a refusal and no code');

    // ---------------------------------------------------------------- what is not a request
    console.log('\n4. What the page refuses');
    await tab('Page.navigate', { url: `${PAGE}?authorization_id=${encodeURIComponent('"><img src=x onerror=alert(1)>')}` });
    check(await until(`${text('status')} === ${JSON.stringify(WORDS.invalid)}`), 'an address that is not a request is told as that');
    check(!(await evaluate(visible('sign-in'))) && (await evaluate("document.querySelectorAll('img').length")) === 0, 'with no sign-in offered and nothing from the address drawn');
    await tab('Page.navigate', { url: `http://127.0.0.1:${CALLBACK_PORT}/frame` });
    // Chrome says so when it refuses, and leaves the frame empty.
    const refused = await (async () => {
      for (let tries = 0; tries < 50; tries++) {
        if (complaints.some((line) => line.includes('frame-ancestors') && line.includes(new URL(PAGE).origin))) return true;
        await sleep(100);
      }
      return false;
    })();
    const { frameTree } = await tab('Page.getFrameTree');
    check(refused && !(frameTree.childFrames ?? []).some((child) => child.frame.url.startsWith(PAGE)), 'another site cannot put the page in a frame: the browser refuses it, by the page’s header');
    await tab('Page.navigate', { url: `http://127.0.0.1:${CALLBACK_PORT}/frame-bare` });
    const inFrame = (expression) => `(() => { const inner = document.getElementById('inner')?.contentDocument; return inner ? (${expression}) : null; })()`;
    check(await until(inFrame(`inner.getElementById('status')?.textContent === ${JSON.stringify(WORDS.framed)}`)), 'on a host that sends no such header, the page itself refuses to work in a frame');
    check((await evaluate(inFrame("inner.getElementById('sign-in').hidden && inner.getElementById('consent').hidden"))) === true, 'and offers no sign-in and no buttons there');

    // ---------------------------------------------------------------- connected apps
    console.log('\n5. Connected apps');
    complaints.length = 0;
    await tab('Page.navigate', { url: PAGE });
    check(await until(visible('sign-in')) && (await evaluate(text('sign-in-lead'))) === WORDS.signInForApps, 'opened by itself, the page asks the person to sign in to see their apps');
    await signIn(email, password);
    check(await until(visible('apps')), 'and lists them');
    const listed = await evaluate("[...document.querySelectorAll('#apps-list li')].map((row) => row.textContent).join('|')");
    check(listed.includes(appName) && listed.split('|').length === 1, 'the app is there, by name');
    await shot('3-connected-apps');
    await evaluate("document.querySelector('#apps-list button').click()");
    check(await until(visible('apps-none')) && (await evaluate(text('apps-none'))) === WORDS.noApps, 'Remove takes it off the list');
    const cut = await call();
    await cut.body?.cancel();
    check(cut.status === 401, `and the app’s next request is refused (${cut.status})`);
    await evaluate("document.getElementById('sign-out').click()");
    check(await until(visible('sign-in')), 'Sign out goes back to the sign-in form');
    check(complaints.length === 0, `with nothing refused by the page’s policy along the way (${complaints.length})`);
    await shot('4-signed-out');
  } finally {
    await chrome?.close().catch(() => {});
    if (client?.client_id) await fetch(`${url}/auth/v1/admin/oauth/clients/${client.client_id}`, { method: 'DELETE', headers: admin }).catch(() => {});
    if (user?.id) await fetch(`${url}/auth/v1/admin/users/${user.id}`, { method: 'DELETE', headers: admin }).catch(() => {});
    server.close();
    callback.close();
  }
  if (failures.length > 0) {
    console.error(`\nFAILED: ${failures.length} check${failures.length === 1 ? '' : 's'} did not pass.`);
    return 1;
  }
  console.log('\nPASSED: the page, walked in Chrome.');
  return 0;
}
