// A stand-in for everything `mcp` talks to. It is chat's stand-in (the same library, the same
// row-level security, the same search) with three things in front of it: Auth's OAuth userinfo
// endpoint, the day's counter for other apps, and tokens shaped like the ones Auth's OAuth server
// signs. It runs offline and records every request as `mcp` sent it.
import { localDate } from '../../_shared/shared/dates.ts';
import type { McpDeps } from '../../mcp/handler.ts';
import { backend as chatBackend, HOSTED_URL, LOCAL_URL, NOW, OPENAI_KEY, PUBLISHABLE_KEY, SECRET_KEY, TOKEN_A, TOKEN_B, USER_A, USER_B } from '../chat/backend.ts';

export * from '../chat/backend.ts';

export const CLIENT_ID = 'c11e0000-0000-4000-8000-000000000016';
export const HOSTED_ENV: Record<string, string> = {
  SUPABASE_URL: HOSTED_URL,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  OPENAI_API_KEY: OPENAI_KEY,
};
/** The address the local stack is reached at from outside, and the issuer its Auth signs with. */
export const LOCAL_PUBLIC = 'http://127.0.0.1:54321';

type Row = Record<string, unknown>;
const b64 = (value: unknown) => btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** A token as Auth's OAuth server signs it for a connected app. `over` changes or removes claims. */
export function oauthToken(sub: string, over: Row = {}, issuer = `${LOCAL_PUBLIC}/auth/v1`): string {
  const claims: Row = {
    iss: issuer,
    sub,
    aud: 'authenticated',
    role: 'authenticated',
    exp: Math.floor(NOW.getTime() / 1000) + 3600,
    iat: Math.floor(NOW.getTime() / 1000),
    email: 'person@scribe.test',
    session_id: '5e551000-0000-4000-8000-000000000016',
    client_id: CLIENT_ID,
    scope: 'email',
    ...over,
  };
  for (const [name, value] of Object.entries(claims)) if (value === undefined) delete claims[name];
  return `${b64({ alg: 'ES256', kid: 'test-key', typ: 'JWT' })}.${b64(claims)}.c2lnbmVkLWJ5LWF1dGg`;
}

export const OAUTH_A = oauthToken(USER_A);
export const OAUTH_B = oauthToken(USER_B);

export type Recorded = { request: Request; body: string; url: URL };

export function backend(options: { env?: Record<string, string> } = {}) {
  const chat = chatBackend({ env: options.env });
  const issuer = options.env?.SUPABASE_URL === HOSTED_URL ? `${HOSTED_URL}/auth/v1` : `${LOCAL_PUBLIC}/auth/v1`;
  const tokens = {
    a: oauthToken(USER_A, {}, issuer),
    b: oauthToken(USER_B, {}, issuer),
  };
  /** Tokens Auth accepts, and whose they are. A test adds its own or takes one away. */
  const accepted = new Map<string, string>([
    [tokens.a, USER_A],
    [tokens.b, USER_B],
    // An app session is a real token to Auth as well. `mcp` has to refuse it by itself.
    [TOKEN_A, USER_A],
  ]);
  const calls: Recorded[] = [];
  const state: { auth: 'up' | 'down'; failing: ((url: URL) => boolean) | null; claimStatus: number } = { auth: 'up', failing: null, claimStatus: 200 };

  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.clone().text();
    const url = new URL(request.url);
    calls.push({ request, body, url });
    const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? null;

    if (url.pathname === '/auth/v1/oauth/userinfo') {
      if (state.auth === 'down') throw new TypeError('connection refused');
      const sub = bearer ? accepted.get(bearer) : undefined;
      if (!sub) return Response.json({ code: 403, error_code: 'session_not_found', msg: 'Session from session_id claim in JWT does not exist' }, { status: 403 });
      return Response.json({ sub, email: 'person@scribe.test', email_verified: true });
    }
    if (state.failing?.(url)) return Response.json({ message: 'UPSTREAM-DETAIL relation "items" is on fire', hint: 'UPSTREAM-DETAIL' }, { status: 500 });

    if (url.pathname === '/rest/v1/rpc/claim_mcp_call') {
      if (state.claimStatus !== 200) return Response.json({ message: 'UPSTREAM-DETAIL' }, { status: state.claimStatus });
      if (request.headers.get('apikey') !== SECRET_KEY || bearer) return Response.json({ message: 'permission denied' }, { status: 403 });
      // As the database does it: the person's day from their own time zone, UTC when it is not one.
      const args = JSON.parse(body) as { p_user_id: string; p_now: string; p_limit: number };
      const stored = chat.tables.profiles.find((profile) => profile.id === args.p_user_id)?.timezone;
      let zone = 'UTC';
      try {
        if (typeof stored === 'string' && stored) {
          new Intl.DateTimeFormat('en-US', { timeZone: stored });
          zone = stored;
        }
      } catch {
        zone = 'UTC';
      }
      const day = localDate(new Date(args.p_now), zone);
      let row = chat.tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === day);
      const used = (row?.mcp_calls as number | undefined) ?? 0;
      if (used >= args.p_limit) return Response.json({ counted: false, time_zone: zone });
      if (!row) chat.tables.usage_daily.push((row = { user_id: args.p_user_id, day, mcp_calls: 0 }));
      row.mcp_calls = used + 1;
      return Response.json({ counted: true, time_zone: zone });
    }

    // The Data API sees the person the token belongs to, as row-level security would.
    const owner = bearer ? accepted.get(bearer) : undefined;
    if (bearer && owner && url.pathname.startsWith('/rest/v1/')) {
      // A connected app reads no profile: the table is closed to it (migration m16_mcp_review).
      if (url.pathname === '/rest/v1/profiles' && bearer !== TOKEN_A && bearer !== TOKEN_B) return Response.json([]);
      const headers = new Headers(request.headers);
      headers.set('authorization', `Bearer ${owner === USER_A ? TOKEN_A : TOKEN_B}`);
      return chat.deps.fetch(new Request(request.url, { method: request.method, headers, body: body || undefined }));
    }
    return chat.deps.fetch(request);
  }) as typeof fetch;

  const deps: McpDeps = { env: chat.deps.env, fetch: fetchImpl, now: () => NOW };

  return {
    deps,
    tables: chat.tables,
    calls,
    state,
    chat,
    tokens,
    accepted,
    /** Requests that left `mcp`, without the ones chat's stand-in made on its behalf. */
    to: (path: string) => calls.filter((call) => call.url.pathname.includes(path)),
    rpcCalls: (name: string) => calls.filter((call) => call.url.pathname === `/rest/v1/rpc/${name}`).map((call) => JSON.parse(call.body) as Row),
    openaiCalls: () => calls.filter((call) => call.url.host === 'api.openai.com'),
  };
}

export type Backend = ReturnType<typeof backend>;

const BASE: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

/** A request to the function as the gateway hands it on. */
export function request(path: string, init: { method?: string; token?: string | null; headers?: Record<string, string>; body?: unknown; raw?: string; base?: string } = {}): Request {
  const method = init.method ?? 'POST';
  const headers: Record<string, string> = { ...BASE, ...init.headers };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  const body = method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || method === 'DELETE' ? undefined : (init.raw ?? JSON.stringify(init.body ?? {}));
  return new Request(`${init.base ?? LOCAL_URL}/functions/v1/mcp${path}`, { method, headers, body });
}

/** The JSON-RPC message in an answer, whether it came as JSON or as one event of a stream. */
export async function message(response: Response): Promise<Record<string, any>> {
  const raw = await response.text();
  if ((response.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const data = raw
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(data[data.length - 1] ?? 'null');
  }
  return JSON.parse(raw);
}

let nextId = 0;
export type Era = '2025' | '2026';

/** One JSON-RPC request, as a client of either protocol era sends it. */
export function rpc(method: string, params: Record<string, unknown> | undefined, token: string | null, era: Era = '2025', init: { headers?: Record<string, string>; base?: string } = {}): Request {
  const id = ++nextId;
  if (era === '2026') {
    const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
    return request('', {
      token,
      base: init.base,
      headers: { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...(method === 'tools/call' ? { 'Mcp-Name': String(params?.name) } : {}), ...init.headers },
      body: { jsonrpc: '2.0', id, method, params: { ...params, _meta: meta } },
    });
  }
  return request('', { token, base: init.base, headers: { 'MCP-Protocol-Version': '2025-06-18', ...init.headers }, body: { jsonrpc: '2.0', id, method, ...(params ? { params } : {}) } });
}

/** What a tool answered: the object it returned, and whether it was an error. */
export type ToolAnswer = { status: number; isError: boolean; data: Record<string, any>; text: string; raw: Record<string, any> };
