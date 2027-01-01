// The page where a person lets another app read their Scribe library (M16). The page itself is
// drawn in a browser, which these tests do not have; every decision it makes is in
// connect-logic.js and is tested here: which address it accepts, what it shows before asking,
// where it will and will not send the browser, and what it sends to Auth.
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { configProblem, consentModel, createConnect, readRequest, safeRedirect, WORDS } from '../oauth/consent/connect-logic.js';

const URL_ = 'https://thasvikhncxkztmxtqgd.supabase.co';
const KEY = 'sb_publishable_test_0123456789';
const AUTHORIZATION = 'k3wq9x7p2mfa4tz8rb1cy6ndh5jg0vse';
const CLIENT = 'c11e0000-0000-4000-8000-000000000016';
const ACCESS = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJwZXJzb24ifQ.c2ln';
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';

const details = (over: Record<string, unknown> = {}) => ({
  authorization_id: AUTHORIZATION,
  redirect_uri: CALLBACK,
  client: { id: CLIENT, name: 'Claude' },
  user: { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', email: 'perce@example.com' },
  scope: 'email',
  ...over,
});

type Sent = { url: string; method: string; headers: Record<string, string>; body: string | null };
function recorder(answer: (sent: Sent) => { status: number; body?: unknown } | Error) {
  const sent: Sent[] = [];
  const fetchImpl = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const entry = { url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body ?? null };
    sent.push(entry);
    const next = answer(entry);
    if (next instanceof Error) throw next;
    return { ok: next.status >= 200 && next.status < 300, status: next.status, json: async () => next.body ?? null };
  };
  return { sent, connect: createConnect({ supabaseUrl: URL_, publishableKey: KEY, fetch: fetchImpl }) };
}

describe('the address the page was opened with', () => {
  it('reads the request Auth sent the person here with', () => {
    expect(readRequest(`?authorization_id=${AUTHORIZATION}`)).toEqual({ view: 'consent', authorizationId: AUTHORIZATION });
    expect(readRequest('?authorization_id=3fa85f64-5717-4562-b3fc-2c963f66afa6')).toEqual({ view: 'consent', authorizationId: '3fa85f64-5717-4562-b3fc-2c963f66afa6' });
  });

  it('shows the connected apps when there is no request', () => {
    expect(readRequest('')).toEqual({ view: 'apps' });
    expect(readRequest('?utm_source=x')).toEqual({ view: 'apps' });
  });

  it('refuses an id that is not one, before it goes into any address', () => {
    for (const bad of ['', '../../admin/users', 'a/b', 'abc', 'x'.repeat(200), `${AUTHORIZATION}?x=1`, `${AUTHORIZATION}%2F..`, 'k3wq 9x7p', '<script>']) {
      expect(readRequest(`?authorization_id=${encodeURIComponent(bad)}`), bad).toEqual({ view: 'invalid' });
    }
    expect(readRequest(`?authorization_id=${AUTHORIZATION}&authorization_id=other0000000000000000`)).toEqual({ view: 'invalid' });
  });

  it('takes nothing else from the address: no address to return to, no app name', () => {
    const request = readRequest(`?authorization_id=${AUTHORIZATION}&redirect=https://evil.example&next=//evil.example&client_name=Claude`);
    expect(request).toEqual({ view: 'consent', authorizationId: AUTHORIZATION });
  });
});

describe('where the browser may be sent', () => {
  it('goes to the address Auth answers with, when it is the app’s registered one', () => {
    const target = `${CALLBACK}?code=3fa85f64-5717-4562-b3fc-2c963f66afa6&state=s1`;
    expect(safeRedirect(target, CALLBACK)).toBe(target);
    expect(safeRedirect('http://127.0.0.1:53682/callback?code=x&state=y', 'http://127.0.0.1:53682/callback')).toBe('http://127.0.0.1:53682/callback?code=x&state=y');
    expect(safeRedirect('cursor://anysphere.cursor-mcp/oauth/callback?code=x', 'cursor://anysphere.cursor-mcp/oauth/callback')).toBe('cursor://anysphere.cursor-mcp/oauth/callback?code=x');
    expect(safeRedirect(`${CALLBACK}?error=access_denied&state=s1`, CALLBACK)).toBe(`${CALLBACK}?error=access_denied&state=s1`);
  });

  it('goes nowhere else', () => {
    for (const bad of [
      'https://evil.example/api/mcp/auth_callback?code=x',
      'https://claude.ai.evil.example/api/mcp/auth_callback?code=x',
      'https://claude.ai@evil.example/api/mcp/auth_callback?code=x',
      'https://claude.ai/api/mcp/auth_callback/../../steal?code=x',
      'https://claude.ai/other?code=x',
      'http://claude.ai/api/mcp/auth_callback?code=x',
      'https://claude.ai:8443/api/mcp/auth_callback?code=x',
      '//evil.example/api/mcp/auth_callback',
      '/oauth/consent',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '',
      null,
      undefined,
      42,
    ]) {
      expect(safeRedirect(bad as string, CALLBACK), String(bad)).toBeNull();
    }
  });

  it('never runs anything, whatever the app registered', () => {
    for (const scheme of ['javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', 'blob:https://x/y', 'about:blank']) {
      expect(safeRedirect(scheme, scheme), scheme).toBeNull();
      expect(safeRedirect(scheme, null), scheme).toBeNull();
    }
  });

  it('follows an approval the person already gave, to a web or app address only', () => {
    // Auth answers with the address alone when this person approved this app before.
    expect(safeRedirect(`${CALLBACK}?code=x`, null)).toBe(`${CALLBACK}?code=x`);
    expect(safeRedirect('http://localhost:53682/callback?code=x', null)).toBe('http://localhost:53682/callback?code=x');
    expect(safeRedirect('http://evil.example/callback?code=x', null)).toBeNull();
    expect(safeRedirect('not an address', null)).toBeNull();
  });
});

describe('what the person is shown before they decide', () => {
  it('names the app, where it sends them back to, and the account', () => {
    expect(consentModel(details())).toEqual({ kind: 'ask', appName: 'Claude', returnsTo: 'claude.ai', email: 'perce@example.com', redirectUri: CALLBACK, staysConnected: false });
    expect(consentModel(details({ redirect_uri: 'http://127.0.0.1:53682/callback' }))).toMatchObject({ kind: 'ask', returnsTo: 'this computer (127.0.0.1:53682)' });
    expect(consentModel(details({ redirect_uri: 'http://localhost:6274/oauth/callback' }))).toMatchObject({ kind: 'ask', returnsTo: 'this computer (localhost:6274)' });
    expect(consentModel(details({ redirect_uri: 'cursor://anysphere.cursor-mcp/oauth/callback' }))).toMatchObject({ kind: 'ask', returnsTo: 'an app on this device (cursor://anysphere.cursor-mcp)' });
  });

  it('does not ask at all when any of the three is missing or the return address is not one', () => {
    for (const broken of [
      details({ client: { id: CLIENT } }),
      details({ client: { id: CLIENT, name: '   ' } }),
      details({ client: null }),
      details({ redirect_uri: undefined }),
      details({ redirect_uri: 'javascript:alert(1)' }),
      details({ redirect_uri: 'http://evil.example/callback' }),
      details({ user: {} }),
      details({ user: { id: 'x', email: '' } }),
      {},
      null,
      'ok',
    ]) {
      expect(consentModel(broken as never), JSON.stringify(broken)).toEqual({ kind: 'broken' });
    }
  });

  it('asks again, and says where it leads, when the person allowed this app before', () => {
    // Auth answers with the address alone, the code already in it. The page still waits for a tap.
    expect(consentModel({ redirect_url: `${CALLBACK}?code=x&state=s1` })).toEqual({ kind: 'again', url: `${CALLBACK}?code=x&state=s1`, returnsTo: 'claude.ai' });
    expect(consentModel({ redirect_url: 'http://127.0.0.1:53682/callback?code=x' })).toEqual({ kind: 'again', url: 'http://127.0.0.1:53682/callback?code=x', returnsTo: 'this computer (127.0.0.1:53682)' });
    expect(consentModel({ redirect_url: 'javascript:alert(1)' })).toEqual({ kind: 'broken' });
    expect(consentModel({ redirect_url: 'http://evil.example/callback?code=x' })).toEqual({ kind: 'broken' });
    expect(WORDS.again('claude.ai')).toBe('You allowed this app before. If you continue, you go back to claude.ai.');
    expect([WORDS.goOn, WORDS.cancel, WORDS.stopped]).toEqual(['Continue', 'Cancel', 'Nothing was sent. You can close this page.']);
  });

  it('refuses a request that asks for more than Scribe gives an app', () => {
    // Reading the library comes with the account's email address, and with nothing else.
    for (const scope of ['email', '', ' email ', 'email email', 'email\n']) expect(consentModel(details({ scope })), JSON.stringify(scope)).toMatchObject({ kind: 'ask' });
    expect(consentModel(details({ scope: 'openid email profile phone' }))).toEqual({
      kind: 'refuse',
      appName: 'Claude',
      returnsTo: 'claude.ai',
      email: 'perce@example.com',
      redirectUri: CALLBACK,
      asked: 'a sign-in token, your name and picture, your phone number',
    });
    // Scopes are told apart by their exact letters.
    expect(consentModel(details({ scope: 'EMAIL' }))).toMatchObject({ kind: 'refuse', asked: '“EMAIL”' });
    expect(consentModel(details({ scope: 'OFFLINE_ACCESS' }))).toMatchObject({ kind: 'refuse', asked: '“OFFLINE_ACCESS”' });
    expect(consentModel(details({ scope: 'profile profile phone' }))).toMatchObject({ kind: 'refuse', asked: 'your name and picture, your phone number' });
    // What an app wrote there is shown as words, cut to a length, never as markup or hidden characters.
    const odd = consentModel(details({ scope: `<img\u202esrc=x> ${'x'.repeat(500)} ${Array.from({ length: 40 }, (_, n) => `s${n}`).join(' ')}` }));
    expect(odd.kind).toBe('refuse');
    if (odd.kind === 'refuse') {
      expect(odd.asked.length).toBeLessThanOrEqual(400);
      expect(odd.asked).not.toMatch(/[\u202a-\u202e]/);
    }
    // Not knowing what was asked is no reason to ask the person.
    for (const scope of [undefined, null, 7, ['email'], { email: true }]) expect(consentModel(details({ scope })), JSON.stringify(scope)).toEqual({ kind: 'broken' });
    expect(WORDS.tooMuch('Claude', 'your phone number')).toBe('Claude asks for more than Scribe gives to other apps: your phone number. It cannot be connected this way.');
    expect(WORDS.back).toBe('Go back to the app');
  });

  it('lets an app ask to stay connected, and says so (Perce, 1 Jan 2027)', () => {
    // Claude Code asks for `offline_access`: a refresh token, so it stays connected. Auth gives one
    // with `email` alone too, so allowing it widens nothing; the page only says it plainly.
    expect(consentModel(details({ scope: 'email' }))).toMatchObject({ kind: 'ask', staysConnected: false });
    expect(consentModel(details({ scope: 'email offline_access' }))).toEqual({
      kind: 'ask',
      appName: 'Claude',
      returnsTo: 'claude.ai',
      email: 'perce@example.com',
      redirectUri: CALLBACK,
      staysConnected: true,
    });
    expect(consentModel(details({ scope: 'offline_access' }))).toMatchObject({ kind: 'ask', staysConnected: true });
    expect(consentModel(details({ scope: ' offline_access  email ' }))).toMatchObject({ kind: 'ask', staysConnected: true });
    // Anything else beside it is still refused, and only what is refused is named.
    expect(consentModel(details({ scope: 'email offline_access profile' }))).toMatchObject({ kind: 'refuse', asked: 'your name and picture' });
    expect(consentModel(details({ scope: 'openid offline_access' }))).toMatchObject({ kind: 'refuse', asked: 'a sign-in token' });
    expect(WORDS.asks('Claude Code', true)).toBe(
      'Claude Code wants to read your saves, Areas and reminders. It will see your email address. It cannot add, change or delete anything. It asks to stay connected without signing in again.',
    );
    expect(WORDS.asks('Claude', false)).toBe(WORDS.asks('Claude'));
  });

  it('shows an app’s name as the app wrote it, cut to a length, never as markup', () => {
    const model = consentModel(details({ client: { id: CLIENT, name: `  Claude <b>official</b> ${'x'.repeat(200)}` } }));
    expect(model.kind).toBe('ask');
    if (model.kind === 'ask') {
      expect(model.appName.length).toBeLessThanOrEqual(60);
      expect(model.appName.startsWith('Claude <b>official</b>')).toBe(true);
    }
  });

  it('says what allowing means, in the words chosen for it', () => {
    expect(WORDS.title).toBe('Connect an app to Scribe');
    expect(WORDS.asks('Claude')).toBe('Claude wants to read your saves, Areas and reminders. It will see your email address. It cannot add, change or delete anything.');
    expect([WORDS.allow, WORDS.deny, WORDS.apps, WORDS.remove]).toEqual(['Allow', 'Don’t allow', 'Connected apps', 'Remove']);
  });
});

describe('what the page sends to Auth', () => {
  it('signs in with the email and password, in the body and nowhere else', async () => {
    const { sent, connect } = recorder(() => ({ status: 200, body: { access_token: ACCESS, refresh_token: 'r3fresh', user: { email: 'perce@example.com' } } }));
    expect(await connect.signIn(' perce@example.com ', 'correct horse')).toEqual({ ok: true, accessToken: ACCESS, email: 'perce@example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(`${URL_}/auth/v1/token?grant_type=password`);
    expect(sent[0].method).toBe('POST');
    expect(sent[0].headers.apikey).toBe(KEY);
    expect(JSON.parse(sent[0].body!)).toEqual({ email: 'perce@example.com', password: 'correct horse' });
    expect(sent[0].url).not.toContain('horse');
  });

  it('tells a wrong password from a network that is down, and says no more than that', async () => {
    const wrong = recorder(() => ({ status: 400, body: { error_code: 'invalid_credentials', msg: 'Invalid login credentials' } }));
    expect(await wrong.connect.signIn('perce@example.com', 'nope')).toEqual({ ok: false, reason: 'wrong' });
    const limited = recorder(() => ({ status: 429 }));
    expect(await limited.connect.signIn('perce@example.com', 'nope')).toEqual({ ok: false, reason: 'later' });
    const down = recorder(() => new TypeError('Failed to fetch'));
    expect(await down.connect.signIn('perce@example.com', 'nope')).toEqual({ ok: false, reason: 'offline' });
    const empty = recorder(() => ({ status: 200, body: {} }));
    expect(await empty.connect.signIn('perce@example.com', 'x')).toEqual({ ok: false, reason: 'offline' });
    const blank = recorder(() => ({ status: 200 }));
    expect(await blank.connect.signIn('', '')).toEqual({ ok: false, reason: 'wrong' });
    expect(blank.sent).toHaveLength(0);
  });

  it('asks Auth what the request is, as the signed-in person', async () => {
    const { sent, connect } = recorder(() => ({ status: 200, body: details() }));
    expect(await connect.authorization(AUTHORIZATION, ACCESS)).toEqual({ ok: true, model: { kind: 'ask', appName: 'Claude', returnsTo: 'claude.ai', email: 'perce@example.com', redirectUri: CALLBACK, staysConnected: false } });
    expect(sent[0]).toMatchObject({ url: `${URL_}/auth/v1/oauth/authorizations/${AUTHORIZATION}`, method: 'GET' });
    expect(sent[0].headers).toMatchObject({ apikey: KEY, Authorization: `Bearer ${ACCESS}` });

    // The two other answers reach the page as they are: one to ask again, one to refuse.
    const before = recorder(() => ({ status: 200, body: { redirect_url: `${CALLBACK}?code=x` } }));
    expect(await before.connect.authorization(AUTHORIZATION, ACCESS)).toEqual({ ok: true, model: { kind: 'again', url: `${CALLBACK}?code=x`, returnsTo: 'claude.ai' } });
    const greedy = recorder(() => ({ status: 200, body: details({ scope: 'openid email' }) }));
    expect(await greedy.connect.authorization(AUTHORIZATION, ACCESS)).toMatchObject({ ok: true, model: { kind: 'refuse', asked: 'a sign-in token' } });
    const unknown = recorder(() => ({ status: 200, body: details({ scope: undefined }) }));
    expect(await unknown.connect.authorization(AUTHORIZATION, ACCESS)).toEqual({ ok: false, reason: 'broken' });

    const gone = recorder(() => ({ status: 404 }));
    expect(await gone.connect.authorization(AUTHORIZATION, ACCESS)).toEqual({ ok: false, reason: 'expired' });
    const bad = recorder(() => ({ status: 200, body: details() }));
    expect(await bad.connect.authorization('../admin', ACCESS)).toEqual({ ok: false, reason: 'expired' });
    expect(bad.sent).toHaveLength(0);
  });

  it('sends the decision and goes only where the request said the app lives', async () => {
    const target = `${CALLBACK}?code=3fa85f64-5717-4562-b3fc-2c963f66afa6&state=s1`;
    const { sent, connect } = recorder(() => ({ status: 200, body: { redirect_url: target } }));
    expect(await connect.decide(AUTHORIZATION, ACCESS, 'approve', CALLBACK)).toEqual({ ok: true, url: target });
    expect(sent[0]).toMatchObject({ url: `${URL_}/auth/v1/oauth/authorizations/${AUTHORIZATION}/consent`, method: 'POST' });
    expect(JSON.parse(sent[0].body!)).toEqual({ action: 'approve' });
    expect(await connect.decide(AUTHORIZATION, ACCESS, 'deny', CALLBACK)).toEqual({ ok: true, url: target });
    expect(JSON.parse(sent[1].body!)).toEqual({ action: 'deny' });

    const elsewhere = recorder(() => ({ status: 200, body: { redirect_url: 'https://evil.example/cb?code=x' } }));
    expect(await elsewhere.connect.decide(AUTHORIZATION, ACCESS, 'approve', CALLBACK)).toEqual({ ok: false, reason: 'broken' });
    const other = recorder(() => ({ status: 200, body: { redirect_url: target } }));
    expect(await other.connect.decide(AUTHORIZATION, ACCESS, 'approve-all' as never, CALLBACK)).toEqual({ ok: false, reason: 'broken' });
    expect(other.sent).toHaveLength(0);
    // Without the address the request named, there is nothing to compare with, so nothing is sent.
    expect(await other.connect.decide(AUTHORIZATION, ACCESS, 'approve', '')).toEqual({ ok: false, reason: 'broken' });
    expect(other.sent).toHaveLength(0);
  });

  it('lists the apps a person connected and removes one', async () => {
    const grants = [
      { client: { id: CLIENT, name: 'Claude' }, scopes: ['email'], granted_at: '2026-12-29T10:00:00Z' },
      { client: { id: 'not-an-id', name: 'Broken' }, scopes: [], granted_at: 'x' },
      { client: { id: 'c11e0000-0000-4000-8000-000000000017', name: '' }, scopes: [], granted_at: '2026-12-28T10:00:00Z' },
    ];
    const { sent, connect } = recorder((entry) => (entry.method === 'DELETE' ? { status: 204 } : { status: 200, body: grants }));
    expect(await connect.apps(ACCESS)).toEqual({
      ok: true,
      apps: [
        { clientId: CLIENT, name: 'Claude', since: '2026-12-29' },
        { clientId: 'c11e0000-0000-4000-8000-000000000017', name: 'An app with no name', since: '2026-12-28' },
      ],
    });
    expect(sent[0]).toMatchObject({ url: `${URL_}/auth/v1/user/oauth/grants`, method: 'GET' });
    expect(await connect.remove(ACCESS, CLIENT)).toEqual({ ok: true });
    expect(sent[1]).toMatchObject({ url: `${URL_}/auth/v1/user/oauth/grants?client_id=${CLIENT}`, method: 'DELETE' });
    expect(await connect.remove(ACCESS, `${CLIENT}&x=1`)).toEqual({ ok: false, reason: 'broken' });
    expect(sent).toHaveLength(2);
  });

  it('ends the session it opened, on this page only', async () => {
    const { sent, connect } = recorder(() => ({ status: 204 }));
    await connect.signOut(ACCESS);
    expect(sent[0]).toMatchObject({ url: `${URL_}/auth/v1/logout?scope=local`, method: 'POST' });
    expect(sent[0].headers.Authorization).toBe(`Bearer ${ACCESS}`);
    const down = recorder(() => new TypeError('Failed to fetch'));
    await expect(down.connect.signOut(ACCESS)).resolves.toBeUndefined();
  });

  it('never puts a password or a token in an address', async () => {
    const { sent, connect } = recorder((entry) => (entry.url.includes('grant_type=password') ? { status: 200, body: { access_token: ACCESS, user: { email: 'p@example.com' } } } : { status: 200, body: details() }));
    await connect.signIn('p@example.com', 'correct horse');
    await connect.authorization(AUTHORIZATION, ACCESS);
    await connect.decide(AUTHORIZATION, ACCESS, 'approve', CALLBACK);
    await connect.apps(ACCESS);
    await connect.remove(ACCESS, CLIENT);
    await connect.signOut(ACCESS);
    for (const entry of sent) {
      expect(entry.url).not.toContain(ACCESS);
      expect(entry.url).not.toContain('horse');
      expect(entry.url.startsWith(`${URL_}/auth/v1/`)).toBe(true);
    }
  });
});

describe('the page’s settings', () => {
  it('needs the project’s address and its publishable key, and refuses anything that is not them', () => {
    expect(configProblem({ supabaseUrl: URL_, publishableKey: KEY })).toBeNull();
    expect(configProblem({ supabaseUrl: 'http://127.0.0.1:54321', publishableKey: KEY })).toBeNull();
    expect(configProblem({ supabaseUrl: URL_, publishableKey: '' })).toBe('publishableKey');
    expect(configProblem({ supabaseUrl: 'http://thasvikhncxkztmxtqgd.supabase.co', publishableKey: KEY })).toBe('supabaseUrl');
    expect(configProblem({ supabaseUrl: `${URL_}/auth/v1`, publishableKey: KEY })).toBe('supabaseUrl');
    expect(configProblem({ supabaseUrl: '', publishableKey: KEY })).toBe('supabaseUrl');
    // A server key must never be put on a web page.
    expect(configProblem({ supabaseUrl: URL_, publishableKey: 'sb_secret_abc' })).toBe('publishableKey');
    expect(configProblem(null as never)).toBe('supabaseUrl');
  });

  it('refuses a key that says it is the service role', () => {
    const serviceRole = `x.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.y`;
    expect(configProblem({ supabaseUrl: URL_, publishableKey: serviceRole })).toBe('publishableKey');
    const anon = `x.${Buffer.from(JSON.stringify({ role: 'anon' })).toString('base64url')}.y`;
    expect(configProblem({ supabaseUrl: URL_, publishableKey: anon })).toBeNull();
  });
});

describe('the headers the page is served with', () => {
  it('keep it out of frames, apart from the window that opened it, and out of caches', () => {
    const headers = Object.fromEntries(
      readFileSync(new URL('../_headers', import.meta.url), 'utf8')
        .split('\n')
        .map((line) => line.match(/^\s+([A-Za-z-]+):\s*(.+)$/))
        .filter((match): match is RegExpMatchArray => match !== null)
        .map((match) => [match[1].toLowerCase(), match[2]]),
    );
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    // A page that opened this one (or that this one opens) gets no handle on its window.
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['cache-control']).toBe('no-store');
    expect(headers['x-content-type-options']).toBe('nosniff');
  });
});
