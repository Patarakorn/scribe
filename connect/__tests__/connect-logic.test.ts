// The page where a person lets another app read their Scribe library (M16). The page itself is
// drawn in a browser, which these tests do not have; every decision it makes is in
// connect-logic.js and is tested here: which address it accepts, what it shows before asking,
// where it will and will not send the browser, and what it sends to Auth.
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
    expect(consentModel(details())).toEqual({ kind: 'ask', appName: 'Claude', returnsTo: 'claude.ai', email: 'perce@example.com', redirectUri: CALLBACK });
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

  it('goes straight on when Auth says the person approved this app before', () => {
    expect(consentModel({ redirect_url: `${CALLBACK}?code=x&state=s1` })).toEqual({ kind: 'go', url: `${CALLBACK}?code=x&state=s1` });
    expect(consentModel({ redirect_url: 'javascript:alert(1)' })).toEqual({ kind: 'broken' });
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
    expect(WORDS.asks('Claude')).toBe('Claude wants to read your saves, Areas and reminders. It cannot add, change or delete anything.');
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
    expect(await connect.authorization(AUTHORIZATION, ACCESS)).toEqual({ ok: true, model: { kind: 'ask', appName: 'Claude', returnsTo: 'claude.ai', email: 'perce@example.com', redirectUri: CALLBACK } });
    expect(sent[0]).toMatchObject({ url: `${URL_}/auth/v1/oauth/authorizations/${AUTHORIZATION}`, method: 'GET' });
    expect(sent[0].headers).toMatchObject({ apikey: KEY, Authorization: `Bearer ${ACCESS}` });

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
