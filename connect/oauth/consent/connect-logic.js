// Every decision of the page where a person lets another app read their Scribe library (M16).
// The page itself (connect.js) only draws what this file decides. Plain JavaScript, so the
// browser runs it as it is, with no build step; connect/__tests__/connect-logic.test.ts tests it.
//
// The rules that matter:
//   - The address the page was opened with gives one thing: the id of the request. Nothing else
//     in it is read, so it cannot name an app or an address to go to.
//   - The person is asked only when the request names the app, where it sends them back to, and
//     whose account is signed in.
//   - An app gets what the page says and no more: a request that asks Auth for anything beyond
//     the account's email address and staying connected (a name, a phone number, a sign-in token)
//     cannot be allowed.
//   - Nothing happens without a tap. An app the person allowed before is still asked about.
//   - The browser is sent only to the address Auth answers with, and only when that is the
//     address the request named.
//   - A password or a token goes in a request's body or header, never in an address.

/** Every word on the page. */
export const WORDS = {
  title: 'Connect an app to Scribe',
  signInFirst: 'Sign in with your Scribe account to continue.',
  signInForApps: 'Sign in with your Scribe account to see the apps you connected.',
  email: 'Email',
  password: 'Password',
  signIn: 'Sign in',
  signOut: 'Sign out',
  /** @param {string} app @param {boolean} [staysConnected] Whether the app asked to stay connected (`offline_access`). */
  asks: (app, staysConnected = false) =>
    `${app} wants to read your saves, Areas and reminders. It will see your email address. It cannot add, change or delete anything.${staysConnected ? ' It asks to stay connected without signing in again.' : ''}`,
  /** @param {string} where */
  again: (where) => `You allowed this app before. If you continue, you go back to ${where}.`,
  /** @param {string} app @param {string} asked */
  tooMuch: (app, asked) => `${app} asks for more than Scribe gives to other apps: ${asked}. It cannot be connected this way.`,
  /** @param {string} where */
  returnsTo: (where) => `After you choose, you go back to ${where}.`,
  /** @param {string} email */
  signedInAs: (email) => `Signed in as ${email}.`,
  stays: 'It keeps this access until you remove it here, under Connected apps.',
  allow: 'Allow',
  deny: 'Don’t allow',
  goOn: 'Continue',
  cancel: 'Cancel',
  back: 'Go back to the app',
  stopped: 'Nothing was sent. You can close this page.',
  apps: 'Connected apps',
  remove: 'Remove',
  noApps: 'No apps are connected.',
  noName: 'An app with no name',
  /** @param {string} day */
  since: (day) => (day ? `Connected ${day}` : 'Connected'),
  working: 'One moment…',
  wrong: 'That email and password do not match.',
  later: 'Too many tries. Wait a minute and try again.',
  offline: 'Scribe could not be reached. Check your connection and try again.',
  expired: 'This request has ended. Go back to the app and start connecting again.',
  broken: 'This request cannot be shown safely, so it was stopped. Go back to the app and start again.',
  invalid: 'This address is not a request to connect an app.',
  framed: 'Open this page in its own tab to continue.',
  notSetUp: 'This page is not set up yet.',
  noScript: 'This page needs JavaScript to connect an app.',
};

const REQUEST_ID = /^[A-Za-z0-9-]{16,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Addresses that run something or open a file. Never followed, whatever an app registered. */
const NEVER = new Set(['javascript:', 'data:', 'vbscript:', 'file:', 'blob:', 'about:', 'filesystem:', 'view-source:']);
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** @param {unknown} value @returns {URL | null} */
function parse(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** An address an app can live at: the web over TLS, this computer, or an app's own scheme. @param {URL} url */
function isAppAddress(url) {
  if (NEVER.has(url.protocol)) return false;
  if (url.username !== '' || url.password !== '') return false;
  if (url.protocol === 'https:') return true;
  if (url.protocol === 'http:') return LOOPBACK.has(url.hostname);
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol);
}

/** @param {unknown} value @param {number} max @returns {string} */
function words(value, max) {
  if (typeof value !== 'string') return '';
  // Control characters could hide or reorder what is shown.
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * What the page was opened for.
 * @param {string} search The address's query string.
 * @returns {{ view: 'consent', authorizationId: string } | { view: 'apps' } | { view: 'invalid' }}
 */
export function readRequest(search) {
  const ids = new URLSearchParams(search).getAll('authorization_id');
  if (ids.length === 0) return { view: 'apps' };
  if (ids.length !== 1 || !REQUEST_ID.test(ids[0])) return { view: 'invalid' };
  return { view: 'consent', authorizationId: ids[0] };
}

/**
 * The address to send the browser to, or null. `expected` is the address the request named as
 * the app's; null only when Auth answered with an address alone because the person approved
 * this app before.
 * @param {unknown} target @param {string | null | undefined} expected @returns {string | null}
 */
export function safeRedirect(target, expected) {
  const url = parse(target);
  if (!url || !isAppAddress(url)) return null;
  if (expected === null || expected === undefined) return url.href;
  const named = parse(expected);
  if (!named || !isAppAddress(named)) return null;
  if (url.protocol !== named.protocol || url.host !== named.host || url.pathname !== named.pathname) return null;
  return url.href;
}

/** Where an address leads, in words a person can check. @param {URL} url */
function whereTo(url) {
  if (url.protocol === 'https:') return url.host;
  if (url.protocol === 'http:') return `this computer (${url.host})`;
  return `an app on this device (${url.protocol}//${url.host})`;
}

/**
 * What an app may ask Auth for: the account's email address, which the token carries anyway, and
 * `offline_access`, to stay connected (allowed by Perce on 1 Jan 2027). Auth hands an app a
 * refresh token whether or not it asks for that, so the second widens nothing; the page says it.
 */
const GIVEN = new Set(['email', 'offline_access']);
/** The other scopes Auth knows, in words. Any other is shown by its own name. */
const SCOPE_WORDS = new Map([
  ['openid', 'a sign-in token'],
  ['profile', 'your name and picture'],
  ['phone', 'your phone number'],
]);

/**
 * What a request asks for beyond what Scribe gives, in words, or '' when it asks for no more.
 * @param {string} scope The request's scopes as Auth reports them, separated by spaces.
 */
function askedBeyond(scope) {
  const more = [...new Set(scope.split(/\s+/).filter((name) => name !== '' && !GIVEN.has(name)))];
  const said = [...new Set(more.map((name) => SCOPE_WORDS.get(name) ?? `“${words(name, 40)}”`))].join(', ');
  return said.length > 400 ? `${said.slice(0, 399)}…` : said;
}

/**
 * What to do with Auth's answer about a request.
 *   ask     the person chooses Allow or Don't allow;
 *   again   they allowed this app before, and Auth answered with the address alone: the page still asks;
 *   refuse  the app asked for more than Scribe gives, and the only way on is back to the app, refused;
 *   broken  the request cannot be shown safely.
 * @param {any} details
 * @returns {{ kind: 'ask', appName: string, returnsTo: string, email: string, redirectUri: string, staysConnected: boolean } | { kind: 'refuse', appName: string, returnsTo: string, email: string, redirectUri: string, asked: string } | { kind: 'again', url: string, returnsTo: string } | { kind: 'broken' }}
 */
export function consentModel(details) {
  if (details === null || typeof details !== 'object') return { kind: 'broken' };
  if (typeof details.redirect_url === 'string' && details.client === undefined) {
    const url = safeRedirect(details.redirect_url, null);
    const to = url ? parse(url) : null;
    return url && to ? { kind: 'again', url, returnsTo: whereTo(to) } : { kind: 'broken' };
  }
  const appName = words(details.client?.name, 60);
  const email = words(details.user?.email, 120);
  const redirect = parse(details.redirect_uri);
  if (!appName || !email || !redirect || !isAppAddress(redirect)) return { kind: 'broken' };
  // Not knowing what was asked is no reason to ask the person.
  if (typeof details.scope !== 'string') return { kind: 'broken' };
  const asked = askedBeyond(details.scope);
  const request = { appName, returnsTo: whereTo(redirect), email, redirectUri: details.redirect_uri };
  if (asked !== '') return { kind: 'refuse', ...request, asked };
  return { kind: 'ask', ...request, staysConnected: details.scope.split(/\s+/).includes('offline_access') };
}

/**
 * What is wrong with the page's settings, or null.
 * @param {{ supabaseUrl?: unknown, publishableKey?: unknown } | null | undefined} config
 * @returns {'supabaseUrl' | 'publishableKey' | null}
 */
export function configProblem(config) {
  const url = parse(config?.supabaseUrl);
  if (!url || !(url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname)))) return 'supabaseUrl';
  if (url.pathname !== '/' || url.search !== '' || url.hash !== '' || url.username !== '') return 'supabaseUrl';
  const key = config?.publishableKey;
  if (typeof key !== 'string' || key.trim() === '') return 'publishableKey';
  // A server key must never be on a web page.
  if (key.startsWith('sb_secret_')) return 'publishableKey';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const claims = JSON.parse(atob(parts[1].replaceAll('-', '+').replaceAll('_', '/')));
      if (claims?.role !== 'anon') return 'publishableKey';
    } catch {
      return 'publishableKey';
    }
  }
  return null;
}

/**
 * The page's requests to Auth. Each answers `{ ok: true, … }` or `{ ok: false, reason }`, where
 * the reason is one of a few words the page has a sentence for (WORDS).
 * @param {{ supabaseUrl: string, publishableKey: string, fetch: (url: string, init?: any) => Promise<any> }} options
 */
export function createConnect({ supabaseUrl, publishableKey, fetch: fetchImpl }) {
  const base = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1`;

  /** @param {string} method @param {string} path @param {string | null} accessToken @param {unknown} [body] */
  async function send(method, path, accessToken, body) {
    /** @type {Record<string, string>} */
    const headers = { apikey: publishableKey };
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    try {
      const response = await fetchImpl(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        // No body, or not JSON: the status says enough.
      }
      return { status: /** @type {number} */ (response.status), ok: response.ok === true, data };
    } catch {
      return { status: 0, ok: false, data: null };
    }
  }

  /** @param {number} status @returns {'offline' | 'later' | 'signin' | 'expired' | 'broken'} */
  const why = (status) => {
    if (status === 0 || status >= 500) return 'offline';
    if (status === 429) return 'later';
    if (status === 401 || status === 403) return 'signin';
    if (status === 404 || status === 410) return 'expired';
    return 'broken';
  };

  return {
    /**
     * @param {string} email @param {string} password
     * @returns {Promise<{ ok: true, accessToken: string, email: string } | { ok: false, reason: 'wrong' | 'later' | 'offline' }>}
     */
    async signIn(email, password) {
      const address = typeof email === 'string' ? email.trim() : '';
      if (!address || typeof password !== 'string' || password === '') return { ok: false, reason: 'wrong' };
      const answer = await send('POST', '/token?grant_type=password', null, { email: address, password });
      if (answer.status === 429) return { ok: false, reason: 'later' };
      if (answer.status >= 400 && answer.status < 500) return { ok: false, reason: 'wrong' };
      const accessToken = answer.data?.access_token;
      if (!answer.ok || typeof accessToken !== 'string' || accessToken === '') return { ok: false, reason: 'offline' };
      return { ok: true, accessToken, email: words(answer.data?.user?.email, 120) || address };
    },

    /**
     * @param {string} authorizationId @param {string} accessToken
     * @returns {Promise<{ ok: true, model: Exclude<ReturnType<typeof consentModel>, { kind: 'broken' }> } | { ok: false, reason: 'offline' | 'later' | 'signin' | 'expired' | 'broken' }>}
     */
    async authorization(authorizationId, accessToken) {
      if (typeof authorizationId !== 'string' || !REQUEST_ID.test(authorizationId)) return { ok: false, reason: 'expired' };
      const answer = await send('GET', `/oauth/authorizations/${authorizationId}`, accessToken);
      if (!answer.ok) return { ok: false, reason: answer.status === 400 ? 'expired' : why(answer.status) };
      const model = consentModel(answer.data);
      return model.kind === 'broken' ? { ok: false, reason: 'broken' } : { ok: true, model };
    },

    /**
     * @param {string} authorizationId @param {string} accessToken @param {'approve' | 'deny'} action
     * @param {string} redirectUri The address the request named as the app's.
     * @returns {Promise<{ ok: true, url: string } | { ok: false, reason: 'offline' | 'later' | 'signin' | 'expired' | 'broken' }>}
     */
    async decide(authorizationId, accessToken, action, redirectUri) {
      if (action !== 'approve' && action !== 'deny') return { ok: false, reason: 'broken' };
      if (typeof authorizationId !== 'string' || !REQUEST_ID.test(authorizationId)) return { ok: false, reason: 'broken' };
      const named = parse(redirectUri);
      if (!named || !isAppAddress(named)) return { ok: false, reason: 'broken' };
      const answer = await send('POST', `/oauth/authorizations/${authorizationId}/consent`, accessToken, { action });
      if (!answer.ok) return { ok: false, reason: answer.status === 400 ? 'expired' : why(answer.status) };
      const url = safeRedirect(answer.data?.redirect_url, redirectUri);
      return url ? { ok: true, url } : { ok: false, reason: 'broken' };
    },

    /**
     * @param {string} accessToken
     * @returns {Promise<{ ok: true, apps: { clientId: string, name: string, since: string }[] } | { ok: false, reason: 'offline' | 'later' | 'signin' | 'expired' | 'broken' }>}
     */
    async apps(accessToken) {
      const answer = await send('GET', '/user/oauth/grants', accessToken);
      if (!answer.ok) return { ok: false, reason: why(answer.status) };
      const grants = Array.isArray(answer.data) ? answer.data : [];
      return {
        ok: true,
        apps: grants
          .filter((grant) => typeof grant?.client?.id === 'string' && UUID.test(grant.client.id))
          .map((grant) => ({
            clientId: grant.client.id,
            name: words(grant.client.name, 60) || WORDS.noName,
            since: typeof grant.granted_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(grant.granted_at) ? grant.granted_at.slice(0, 10) : '',
          })),
      };
    },

    /**
     * @param {string} accessToken @param {string} clientId
     * @returns {Promise<{ ok: true } | { ok: false, reason: 'offline' | 'later' | 'signin' | 'expired' | 'broken' }>}
     */
    async remove(accessToken, clientId) {
      if (typeof clientId !== 'string' || !UUID.test(clientId)) return { ok: false, reason: 'broken' };
      const answer = await send('DELETE', `/user/oauth/grants?client_id=${clientId}`, accessToken);
      return answer.ok ? { ok: true } : { ok: false, reason: why(answer.status) };
    },

    /** Ends the session this page opened, and only that one. @param {string} accessToken @returns {Promise<void>} */
    async signOut(accessToken) {
      await send('POST', '/logout?scope=local', accessToken);
    },
  };
}
