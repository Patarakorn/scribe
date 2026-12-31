// mcp: the person's Scribe library for another app, over the Model Context Protocol (M16).
//
// An app such as an AI assistant connects here. The person signs in through Supabase Auth's OAuth
// server and approves the app on a web page; the app then sends the access token Auth gave it
// with every request. Four tools, all read-only (tools.ts).
//
//   GET  /mcp/.well-known/oauth-protected-resource   where an app learns which Auth to use
//   POST /mcp                                        the protocol itself
//
// What keeps this safe does not rest on this file alone:
//   - The token is the person's own session with a `client_id` claim. The database lets such a
//     token read seven tables, and in them only the rows the tools show, and change nothing
//     (migrations m16_mcp and m16_mcp_review), and `chat`, `capture` and `account` refuse it.
//     This function is one of several doors that are closed to it, and the only one that is open.
//   - Every read is the Data API with the caller's token, so row-level security decides what a
//     tool can see. The server key is used for one thing: counting the call against the day.
//   - Only an app's token is served here: a Scribe app session (no `client_id`) is refused.
//
// Auth is asked about every token on every request (signature, expiry, that the session still
// exists), so access a person removed stops at the next request.
//
// Nothing a person saved or asked is logged, and no token: log lines carry ids, tool names,
// counts and setting names only.
import { createMcpHandler } from '@modelcontextprotocol/server';

import { oauthClientOf, tokenClaims } from '../_shared/caller.ts';
import { UUID } from '../_shared/library.ts';
import { restClient, type RestResult } from '../_shared/rest.ts';
import { firstKey, isLocalUrl, LOCAL_HOSTS } from '../_shared/settings.ts';
import { fakeEmbedding } from '../_shared/shared/fake-ai.ts';
import { EMBEDDING_DIMENSIONS, MODELS } from '../_shared/shared/models.ts';
import { embed } from '../_shared/shared/openai.ts';
import { buildServer, ReadFailed, type Session } from './tools.ts';

export type McpDeps = {
  env: { get(name: string): string | undefined };
  fetch: typeof fetch;
  now: () => Date;
};

/** Tool calls a person's connected apps may make in one day, all apps together. */
export const CALLS_PER_DAY = 300;
/** A question, a few ids. Nothing a tool takes comes near this. */
const MAX_BODY_BYTES = 64 * 1024;
/**
 * A token carries the person's `user_metadata` and `app_metadata`, so its length is theirs and
 * not fixed. This is what gateways take as one header line; anything longer is not a token.
 */
const MAX_TOKEN_CHARS = 8192;
/** The one scope an app needs to ask for. The consent page refuses a request for more (connect/). */
const SCOPE = 'email';
const AUTH_TIMEOUT_MS = 8000;
const METADATA_PATHS = new Set(['/.well-known/oauth-protected-resource', '/oauth-protected-resource']);
/** What a client may ask for. Everything else the protocol knows (resources, prompts, subscriptions, tasks) is not here. */
const REQUESTS = new Set(['initialize', 'ping', 'tools/list', 'tools/call', 'server/discover']);
const NOTIFICATIONS = new Set(['notifications/initialized', 'notifications/cancelled']);
/** Where the local stack is reached when the request does not say. */
const LOCAL_PUBLIC = 'http://127.0.0.1:54321';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

type Settings = {
  supabaseUrl: string;
  serverKey: string;
  publishableKey: string;
  local: boolean;
  ai: { mode: 'fake' } | { mode: 'openai'; apiKey: string } | { mode: 'none' };
};

function loadSettings(env: McpDeps['env']): Settings | { missing: string[] } {
  const supabaseUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '');
  const serverKey = firstKey(env.get('SUPABASE_SECRET_KEYS')) ?? env.get('SUPABASE_SERVICE_ROLE_KEY');
  // Never taken from the request: an app that connects here sends no project key.
  const publishableKey = firstKey(env.get('SUPABASE_PUBLISHABLE_KEYS')) ?? env.get('SUPABASE_ANON_KEY') ?? env.get('SCRIBE_PUBLISHABLE_KEY');
  const missing = [!supabaseUrl && 'SUPABASE_URL', !serverKey && 'SUPABASE_SECRET_KEYS', !publishableKey && 'SUPABASE_PUBLISHABLE_KEYS'].filter((name): name is string => typeof name === 'string');
  if (missing.length > 0) return { missing };
  const local = isLocalUrl(supabaseUrl);
  const openaiKey = env.get('OPENAI_API_KEY');
  // The stand-in for the embedding exists for this machine only. Without a key the search goes by words.
  const ai: Settings['ai'] = local && env.get('SCRIBE_AI') === 'fake' ? { mode: 'fake' } : openaiKey ? { mode: 'openai', apiKey: openaiKey } : { mode: 'none' };
  return { supabaseUrl: supabaseUrl!, serverKey: serverKey!, publishableKey: publishableKey!, local, ai };
}

/**
 * The project's address as an app outside sees it. On a hosted project that is SUPABASE_URL and
 * nothing a request says can change it. On the local stack, where SUPABASE_URL is the address
 * inside Docker, it is the address the gateway was reached at, if that is this machine.
 */
function publicBase(settings: Settings, request: Request): string {
  if (!settings.local) return settings.supabaseUrl;
  const proto = request.headers.get('x-forwarded-proto');
  const host = request.headers.get('x-forwarded-host');
  const port = request.headers.get('x-forwarded-port');
  if ((proto === 'http' || proto === 'https') && host && host !== 'kong' && LOCAL_HOSTS.has(host) && (!port || /^\d{1,5}$/.test(port))) return `${proto}://${host}${port ? `:${port}` : ''}`;
  return LOCAL_PUBLIC;
}

/** True when Auth of this project signed the token, as far as its `iss` says. Auth checks the signature. */
function issuedHere(issuer: unknown, settings: Settings): boolean {
  if (typeof issuer !== 'string') return false;
  if (!settings.local) return issuer === `${settings.supabaseUrl}/auth/v1`;
  try {
    const url = new URL(issuer);
    return LOCAL_HOSTS.has(url.hostname) && url.pathname === '/auth/v1' && url.search === '' && url.hash === '' && url.username === '';
  } catch {
    return false;
  }
}

type Caller = { userId: string; clientId: string };

/** What can be told from the token alone, before Auth is asked: is this a connected app's token for this project, still in date. */
function readCaller(token: string, settings: Settings, now: Date): Caller | null {
  if (token.length > MAX_TOKEN_CHARS) return null;
  const claims = tokenClaims(token);
  if (!claims) return null;
  const clientId = oauthClientOf(token);
  if (!clientId || !UUID.test(clientId)) return null;
  if (typeof claims.sub !== 'string' || !UUID.test(claims.sub)) return null;
  if (claims.role !== 'authenticated' || claims.aud !== 'authenticated') return null;
  if (typeof claims.exp !== 'number' || !(claims.exp * 1000 > now.getTime())) return null;
  if (!issuedHere(claims.iss, settings)) return null;
  return { userId: claims.sub.toLowerCase(), clientId: clientId.toLowerCase() };
}

/**
 * The request's body as text, or null when it is larger than a question can be. A body that is
 * too large is still read to its end, and dropped: on the hosted platform a body cancelled or
 * left unread kept the worker, and the answer became a 503 after a long wait (M15, M16 on hosted).
 */
async function readBody(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return '';
  let tooLarge = Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (tooLarge) continue;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      tooLarge = true;
      chunks.length = 0;
      continue;
    }
    chunks.push(value);
  }
  if (tooLarge) return null;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

const rpcError = (id: unknown, code: number, message: string, status = 200) => json({ jsonrpc: '2.0', id: typeof id === 'string' || typeof id === 'number' ? id : null, error: { code, message } }, status);

// One handler for every request. The server it builds is made for one call and holds that
// caller's session, which arrives beside the request and never from it.
const protocol = createMcpHandler((context) => buildServer((context.authInfo?.extra as { session: Session }).session), {
  legacy: 'stateless',
  responseMode: 'json',
  keepAliveMs: 0,
  maxRequestBodySize: MAX_BODY_BYTES,
  // Names only: an error from underneath may hold what was asked.
  onerror: (error) => console.error('mcp protocol error', { name: error?.name }),
  logger: {},
});

export async function handleMcp(request: Request, deps: McpDeps): Promise<Response> {
  // A browser says which page a request comes from. No page has a reason to call this, so every
  // origin is refused unless Perce listed it (the protocol asks servers to check, against DNS
  // rebinding). Apps that are not browsers send no Origin.
  const origin = request.headers.get('origin');
  if (origin !== null) {
    const allowed = (deps.env.get('SCRIBE_MCP_ALLOWED_ORIGINS') ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
    if (!allowed.includes(origin)) return json({ error: 'forbidden' }, 403);
  }
  // A preflight is told nothing: no page is allowed to call.
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });

  const path = new URL(request.url).pathname.replace(/^(?:\/functions\/v1)?\/mcp(?=\/|$)/, '').replace(/\/+$/, '');
  const metadata = METADATA_PATHS.has(path);
  if (!metadata && path !== '') return json({ error: 'not found' }, 404);
  if (metadata && request.method !== 'GET') return json({ error: 'method not allowed' }, 405, { Allow: 'GET' });
  if (!metadata && request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });

  const settings = loadSettings(deps.env);
  if ('missing' in settings) {
    // Names only. Values never reach the log.
    console.error('mcp is missing settings', { missing: settings.missing });
    return json({ error: 'mcp is not configured' }, 500);
  }

  const base = publicBase(settings, request);
  const resource = `${base}/functions/v1/mcp`;
  if (metadata) {
    // RFC 9728. Auth has no scope that narrows access, the database does that. The one scope
    // named is the least Auth gives, so that an app asks for it and not for a name or a phone number.
    return json({ resource, authorization_servers: [`${base}/auth/v1`], bearer_methods_supported: ['header'], scopes_supported: [SCOPE], resource_name: 'Scribe' });
  }

  const challenge = (invalid: boolean) =>
    json({ error: 'unauthorized' }, 401, { 'WWW-Authenticate': `Bearer ${invalid ? 'error="invalid_token", ' : ''}resource_metadata="${resource}/.well-known/oauth-protected-resource", scope="${SCOPE}"` });

  // The header only. A token in the address would end up in logs along the way.
  const authorization = request.headers.get('authorization');
  if (!authorization) return challenge(false);
  const token = authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
  const caller = token ? readCaller(token, settings, deps.now()) : null;
  if (!token || !caller) return challenge(true);

  const raw = await readBody(request);
  if (raw === null) return json({ error: 'too large' }, 413);

  // Auth decides: the signature, the expiry, that the person exists and is not banned, and that
  // the session behind the token is still there (it is gone once the person removes the app).
  try {
    const who = await deps.fetch(`${settings.supabaseUrl}/auth/v1/oauth/userinfo`, {
      headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
    if (!who.ok) {
      await who.body?.cancel();
      if (who.status >= 500 || who.status === 429) return json({ error: 'try again' }, 503);
      return challenge(true);
    }
    const sub = ((await who.json()) as { sub?: unknown } | null)?.sub;
    if (typeof sub !== 'string' || sub.toLowerCase() !== caller.userId) return challenge(true);
  } catch (error) {
    console.error('could not reach Auth', { name: (error as Error).name });
    return json({ error: 'try again' }, 503);
  }

  let message: unknown;
  try {
    message = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, 'Parse error', 400);
  }
  if (typeof message !== 'object' || message === null || Array.isArray(message)) return rpcError(null, -32600, 'Invalid request', 400);
  const { id, method } = message as { id?: unknown; method?: unknown };
  if (typeof method !== 'string') return rpcError(id, -32600, 'Invalid request', 400);
  if (id === undefined || id === null) {
    // A notification. The two that mean something go on; any other is acknowledged and dropped.
    if (!NOTIFICATIONS.has(method)) return new Response(null, { status: 202 });
  } else if (!REQUESTS.has(method)) {
    return rpcError(id, -32601, 'Method not found');
  }

  const user = restClient(settings, deps.fetch, { token });
  const strict = async (answer: Promise<RestResult>) => {
    const result = await answer;
    if (!result.ok) throw new ReadFailed(result.status);
    return result;
  };
  const ai = settings.ai;
  const session: Session = {
    userId: caller.userId,
    clientId: caller.clientId,
    select: (path) => strict(user.select(path)),
    search: (args) => strict(user.rpc('hybrid_search', args)),
    embed: async (query) => {
      if (ai.mode === 'fake') {
        const vector = fakeEmbedding(query, EMBEDDING_DIMENSIONS);
        return vector.some((value) => value !== 0) ? vector : null;
      }
      if (ai.mode === 'none') return null;
      try {
        return (await embed({ apiKey: ai.apiKey, fetch: deps.fetch, signal: AbortSignal.timeout(AUTH_TIMEOUT_MS) }, MODELS.embedding, [query.slice(0, 400)])).vectors[0] ?? null;
      } catch (error) {
        // Search still works by words alone.
        console.error('could not embed the search', { name: (error as Error).name });
        return null;
      }
    },
    // The one use of the server key: the counter a person, and an app of theirs, may not move.
    // It answers with the person's time zone as well, which an app's token cannot read.
    claim: async () => {
      const counted = await restClient(settings, deps.fetch, 'server').rpc('claim_mcp_call', { p_user_id: caller.userId, p_now: deps.now().toISOString(), p_limit: CALLS_PER_DAY });
      const answer = counted.ok ? (counted.data as { counted?: unknown; time_zone?: unknown } | null) : null;
      // Anything but a plain yes or no is a counter that failed, and nothing is read.
      if (typeof answer !== 'object' || answer === null || Array.isArray(answer) || typeof answer.counted !== 'boolean') return { outcome: 'failed' };
      return { outcome: answer.counted ? 'counted' : 'limit', timeZone: typeof answer.time_zone === 'string' ? answer.time_zone : null };
    },
    now: deps.now,
  };

  // The protocol library gets the message and the headers that are its own. It does not get the token.
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: request.headers.get('accept') ?? 'application/json, text/event-stream' });
  for (const [name, value] of request.headers) if (name.toLowerCase().startsWith('mcp-')) headers.set(name, value);
  try {
    const answer = await protocol.fetch(new Request(resource, { method: 'POST', headers, body: raw }), {
      authInfo: { token: '', clientId: caller.clientId, scopes: [], extra: { session } },
      parsedBody: message,
    });
    const out = new Headers(answer.headers);
    out.set('Cache-Control', 'no-store');
    for (const name of [...out.keys()]) if (name.toLowerCase().startsWith('access-control-')) out.delete(name);
    return new Response(answer.body, { status: answer.status, headers: out });
  } catch (error) {
    console.error('mcp failed', { name: (error as Error).name });
    return rpcError(id, -32603, 'Internal error', 500);
  }
}
