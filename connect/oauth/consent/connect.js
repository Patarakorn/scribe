// Draws the page. Every decision is in connect-logic.js; this file moves its answers onto the
// screen and the person's choices back. Text is always set as text, never as markup.
//
// The session this page opens lives in a variable for as long as the page is open. It is never
// stored, and it is ended before the browser leaves for the app.
import { CONFIG } from './config.js';
import { configProblem, createConnect, readRequest, WORDS } from './connect-logic.js';

/** @param {string} id */
const el = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
const status = el('status');

/** @param {string} text @param {'error' | 'info'} [kind] */
function say(text, kind = 'info') {
  status.textContent = text;
  status.dataset.kind = kind;
}

/** @param {string} id */
function show(id) {
  for (const section of ['sign-in', 'consent', 'apps']) el(section).hidden = section !== id;
}

function start() {
  document.title = WORDS.title;
  el('title').textContent = WORDS.title;

  // Inside a frame another site could lay its own picture over the buttons.
  if (window.top !== window.self) return say(WORDS.framed, 'error');
  if (configProblem(CONFIG) !== null) return say(WORDS.notSetUp, 'error');

  const request = readRequest(window.location.search);
  if (request.view === 'invalid') return say(WORDS.invalid, 'error');

  const connect = createConnect({ supabaseUrl: CONFIG.supabaseUrl, publishableKey: CONFIG.publishableKey, fetch: (url, init) => fetch(url, init) });
  /** @type {string | null} */
  let accessToken = null;
  /** The email of the account that signed in on this page, for the line that says whose it is. */
  let signedInAs = '';
  let busy = false;

  /** Ends the session and sends the browser on. @param {string} url */
  async function leave(url) {
    say(WORDS.working);
    const token = accessToken;
    accessToken = null;
    if (token) await connect.signOut(token);
    window.location.replace(url);
  }

  /** @param {'offline' | 'later' | 'signin' | 'expired' | 'broken'} reason */
  function stop(reason) {
    if (reason === 'signin') {
      accessToken = null;
      show('sign-in');
      return say('');
    }
    say(WORDS[reason], 'error');
  }

  /** One thing at a time: a second press while a request is out does nothing. @param {() => Promise<void>} work */
  async function once(work) {
    if (busy) return;
    busy = true;
    for (const button of document.querySelectorAll('button')) button.disabled = true;
    try {
      await work();
    } finally {
      busy = false;
      for (const button of document.querySelectorAll('button')) button.disabled = false;
    }
  }

  async function showApps() {
    if (!accessToken) return;
    const answer = await connect.apps(accessToken);
    if (!answer.ok) return stop(answer.reason);
    const list = el('apps-list');
    list.replaceChildren();
    for (const app of answer.apps) {
      const row = document.createElement('li');
      const about = document.createElement('div');
      const name = document.createElement('span');
      name.textContent = app.name;
      const since = document.createElement('span');
      since.className = 'quiet';
      since.textContent = WORDS.since(app.since);
      about.append(name, since);
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = WORDS.remove;
      remove.setAttribute('aria-label', `${WORDS.remove} ${app.name}`);
      remove.addEventListener('click', () =>
        once(async () => {
          if (!accessToken) return;
          const removed = await connect.remove(accessToken, app.clientId);
          if (!removed.ok) return stop(removed.reason);
          await showApps();
        }),
      );
      row.append(about, remove);
      list.append(row);
    }
    el('apps-none').hidden = answer.apps.length > 0;
    say('');
    show('apps');
  }

  /** @param {string} authorizationId */
  async function showRequest(authorizationId) {
    if (!accessToken) return;
    const answer = await connect.authorization(authorizationId, accessToken);
    if (!answer.ok) return stop(answer.reason);
    const model = answer.model;
    const allow = el('allow');
    const deny = el('deny');

    if (model.kind === 'again') {
      // The person allowed this app before, and Auth has already answered for them. The page
      // still asks, and the browser goes nowhere until they tap.
      el('consent-asks').textContent = WORDS.again(model.returnsTo);
      el('consent-returns').hidden = true;
      el('consent-stays').hidden = false;
      el('consent-account').textContent = signedInAs ? WORDS.signedInAs(signedInAs) : '';
      allow.hidden = false;
      allow.textContent = WORDS.goOn;
      deny.textContent = WORDS.cancel;
      allow.onclick = () => once(() => leave(model.url));
      deny.onclick = () =>
        once(async () => {
          const token = accessToken;
          accessToken = null;
          if (token) await connect.signOut(token);
          el('consent').hidden = true;
          say(WORDS.stopped);
        });
      say('');
      return show('consent');
    }

    /** @param {'approve' | 'deny'} action */
    const decide = (action) =>
      once(async () => {
        if (!accessToken) return;
        const decided = await connect.decide(authorizationId, accessToken, action, model.redirectUri);
        if (!decided.ok) return stop(decided.reason);
        await leave(decided.url);
      });
    el('consent-returns').textContent = WORDS.returnsTo(model.returnsTo);
    el('consent-account').textContent = WORDS.signedInAs(model.email);
    if (model.kind === 'refuse') {
      // The app asked Auth for more than reading. There is nothing to allow and nothing to
      // choose: the one button sends the person back to the app with a refusal.
      el('consent-asks').textContent = WORDS.tooMuch(model.appName, model.asked);
      el('consent-returns').hidden = true;
      el('consent-stays').hidden = true;
      allow.hidden = true;
      allow.onclick = null;
      deny.textContent = WORDS.back;
    } else {
      el('consent-asks').textContent = WORDS.asks(model.appName, model.staysConnected);
      el('consent-returns').hidden = false;
      el('consent-stays').hidden = false;
      allow.hidden = false;
      allow.textContent = WORDS.allow;
      allow.onclick = () => decide('approve');
      deny.textContent = WORDS.deny;
    }
    deny.onclick = () => decide('deny');
    say('');
    show('consent');
  }

  el('sign-in-lead').textContent = request.view === 'consent' ? WORDS.signInFirst : WORDS.signInForApps;
  el('email-label').textContent = WORDS.email;
  el('password-label').textContent = WORDS.password;
  el('sign-in-button').textContent = WORDS.signIn;
  el('consent-stays').textContent = WORDS.stays;
  el('allow').textContent = WORDS.allow;
  el('deny').textContent = WORDS.deny;
  el('apps-title').textContent = WORDS.apps;
  el('apps-none').textContent = WORDS.noApps;
  el('sign-out').textContent = WORDS.signOut;

  el('sign-in').addEventListener('submit', (event) => {
    // The form itself is never sent: the fields would end up in an address.
    event.preventDefault();
    once(async () => {
      const email = /** @type {HTMLInputElement} */ (el('email'));
      const password = /** @type {HTMLInputElement} */ (el('password'));
      say(WORDS.working);
      const signedIn = await connect.signIn(email.value, password.value);
      password.value = '';
      if (!signedIn.ok) return say(WORDS[signedIn.reason], 'error');
      accessToken = signedIn.accessToken;
      signedInAs = signedIn.email;
      el('apps-account').textContent = WORDS.signedInAs(signedIn.email);
      if (request.view === 'consent') await showRequest(request.authorizationId);
      else await showApps();
    });
  });

  el('sign-out').addEventListener('click', () =>
    once(async () => {
      const token = accessToken;
      accessToken = null;
      if (token) await connect.signOut(token);
      show('sign-in');
      say('');
    }),
  );

  show('sign-in');
}

start();
