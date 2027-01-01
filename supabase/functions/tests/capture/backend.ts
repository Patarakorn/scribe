// A small stand-in for everything `capture` talks to: Auth, the Data API with row-level security,
// Storage, the queue and the model. It runs offline and records every request.
import type { CaptureDeps } from '../../capture/handler.ts';
import { PUBLISHABLE_KEY, QUEUE_URL, REGION, SECRET_KEY } from '../pipeline-ping/helpers.ts';

export { PUBLISHABLE_KEY, QUEUE_URL, REGION, SECRET_KEY };
export const SUPABASE_URL = 'https://project.supabase.co';
export const OPENAI_KEY = 'sk-test-openai-key-0123456789';
export const USER_A = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const USER_B = '11111111-2222-4333-8444-555555555555';
export const TOKEN_A = 'user-a.jwt.token';
export const TOKEN_B = 'user-b.jwt.token';
export const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
export const NOW = new Date('2026-12-24T15:00:00.000Z');

export const ENV: Record<string, string> = {
  SUPABASE_URL,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  SCRIBE_AWS_ACCESS_KEY_ID: 'AKIATESTTESTTESTTEST',
  SCRIBE_AWS_SECRET_ACCESS_KEY: 'test/secret/access/key/0123456789abcdefgh',
  SCRIBE_AWS_REGION: REGION,
  SCRIBE_SQS_QUEUE_URL: QUEUE_URL,
  OPENAI_API_KEY: OPENAI_KEY,
};

type Row = Record<string, unknown>;
// recording_segments is read by its owner and written by the server only, so it is not in this list.
// item_revisions (M18): what Ask's edit put back on Undo, read and marked undone with the person's token.
const USER_TABLES = new Set(['items', 'areas', 'item_areas', 'reminders', 'profiles', 'goals', 'corrections', 'devices', 'recording_notes', 'item_goals', 'memory_facts', 'reminder_areas', 'item_revisions']);
// A person may answer a proposal (its status) and nothing else: rows are made and removed by the server.
const USER_PATCH_ONLY: Record<string, string[]> = { item_relations: ['status'] };
const SERVER_ONLY_WRITES = new Set(['job_log', 'usage_daily']);
const KEYS: Record<string, string[]> = {
  items: ['id'],
  item_areas: ['item_id', 'area_id'],
  reminders: ['id'],
  job_log: ['id'],
  areas: ['id'],
  recording_segments: ['item_id', 'ord'],
  item_goals: ['item_id', 'goal_id'],
  item_relations: ['parent_item_id', 'child_item_id'],
  memory_facts: ['id'],
  goals: ['id'],
  reminder_areas: ['reminder_id', 'area_id'],
  corrections: ['id'],
};

const area = (n: number, user: string, name: string, emoji: string): Row => ({
  id: `a000000${n}-0000-4000-8000-000000000000`,
  user_id: user,
  name,
  emoji,
  sort: n,
  deleted_at: null,
});

export const FUN = 'a0000003-0000-4000-8000-000000000000';
export const SCHOOL = 'a0000001-0000-4000-8000-000000000000';

export type Triage = { status?: number; delayMs?: number; body?: (prompt: string) => unknown };
/** What YouTube or TikTok say about a link before it is read. */
export type Preview = { status?: number; delayMs?: number; title?: string; author?: string };

/** The capture token of a phone, and the SHA-256 hash the database keeps of it. */
export const CAPTURE_TOKEN = 'c4pture-token-of-phone-a-0123456789abcdefghijklmnop';
export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function backend(options: { env?: Record<string, string>; triage?: Triage; triageTimeoutMs?: number } = {}) {
  const tables: Record<string, Row[]> = {
    profiles: [
      { id: USER_A, user_id: USER_A, timezone: 'America/New_York', settings: { suggestions_on: true } },
      { id: USER_B, user_id: USER_B, timezone: 'UTC', settings: { suggestions_on: true } },
    ],
    areas: [area(1, USER_A, 'School', '🎓'), area(2, USER_A, 'Sports', '🏀'), area(3, USER_A, 'Fun', '🎈'), area(9, USER_B, 'Secret Plans', '🕵️')],
    goals: [{ id: 'g0000001-0000-4000-8000-000000000000', user_id: USER_A, text: 'Host more dinners', emoji: '🍲', active: true }],
    corrections: [],
    items: [],
    item_areas: [],
    reminders: [],
    reminder_areas: [],
    devices: [],
    job_log: [],
    usage_daily: [],
    recording_segments: [],
    recording_notes: [],
    item_relations: [],
    item_goals: [],
    memory_facts: [],
    item_revisions: [],
  };
  const files = new Set<string>();
  /** What the server put in storage itself (M15: a shared picture's thumbnail): its type and size, by path. */
  const stored = new Map<string, { type: string; bytes: number }>();
  /** The upload addresses the server signed (M15), by path. */
  const signed: string[] = [];
  /** The type a file at an upload address was declared as, when a test says it was not a JPEG. */
  const declared = new Map<string, string>();
  const calls: { request: Request; body: string }[] = [];
  const state: { triage: Triage; sqsStatus: number; preview: Preview; storageStatus: number } = { triage: options.triage ?? {}, sqsStatus: 200, preview: {}, storageStatus: 200 };
  let counter = 0;

  const who = (request: Request): { role: 'service' } | { role: 'user'; id: string } | { role: 'none' } => {
    const bearer = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (bearer === TOKEN_A) return { role: 'user', id: USER_A };
    if (bearer === TOKEN_B) return { role: 'user', id: USER_B };
    if (request.headers.get('apikey') === SECRET_KEY && !bearer) return { role: 'service' };
    return { role: 'none' };
  };

  const matches = (row: Row, params: URLSearchParams) => {
    for (const [column, condition] of params) {
      if (['select', 'order', 'limit', 'on_conflict'].includes(column)) continue;
      const value = row[column] ?? null;
      if (column === 'or') {
        // or=(a.eq.1,b.is.null): any one of the conditions.
        const any = condition.slice(1, -1).split(',').some((part) => {
          const [name, ...rest] = part.split('.');
          return matches(row, new URLSearchParams([[name, rest.join('.')]]));
        });
        if (!any) return false;
      } else if (condition.startsWith('eq.')) {
        if (String(value) !== condition.slice(3)) return false;
      } else if (condition.startsWith('neq.')) {
        if (String(value) === condition.slice(4)) return false;
      } else if (condition.startsWith('lt.')) {
        if (value === null || !(String(value) < condition.slice(3).replace(/^"|"$/g, ''))) return false;
      } else if (condition === 'not.is.null') {
        if (value === null) return false;
      } else if (condition === 'is.false') {
        if (value !== false) return false;
      } else if (condition === 'is.null') {
        if (value !== null) return false;
      } else if (condition === 'is.true') {
        if (value !== true) return false;
      } else if (condition.startsWith('in.(')) {
        const wanted = condition.slice(4, -1).split(',').map((part) => part.replace(/^"|"$/g, ''));
        if (!wanted.includes(String(value))) return false;
      } else {
        throw new Error(`the stand-in backend does not know the filter ${column}=${condition}`);
      }
    }
    return true;
  };

  const rest = (request: Request, body: string, url: URL): Response => {
    const caller = who(request);
    if (caller.role === 'none') return Response.json({ message: 'no access' }, { status: 401 });
    const name = url.pathname.replace('/rest/v1/', '');

    if (name === 'rpc/bump_usage') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_captures: number };
      const row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (row) row.captures = (row.captures as number) + args.p_captures;
      else tables.usage_daily.push({ user_id: args.p_user_id, day: args.p_day, captures: args.p_captures });
      return new Response(null, { status: 204 });
    }

    if (name === 'rpc/bump_recording') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_seconds: number };
      const row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (row) row.recording_seconds = ((row.recording_seconds as number | undefined) ?? 0) + args.p_seconds;
      else tables.usage_daily.push({ user_id: args.p_user_id, day: args.p_day, captures: 0, recording_seconds: args.p_seconds });
      return new Response(null, { status: 204 });
    }

    if (name === 'rpc/claim_capture') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_limit: number };
      let row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (!row) tables.usage_daily.push((row = { user_id: args.p_user_id, day: args.p_day, captures: 0 }));
      if ((row.captures as number) >= args.p_limit) return Response.json(false);
      row.captures = (row.captures as number) + 1;
      return Response.json(true);
    }

    if (name === 'rpc/release_capture') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string };
      const row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (row && (row.captures as number) > 0) row.captures = (row.captures as number) - 1;
      return new Response(null, { status: 204 });
    }

    if (name === 'rpc/claim_recording_start') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_capture_limit: number; p_seconds_limit: number };
      let row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (!row) tables.usage_daily.push((row = { user_id: args.p_user_id, day: args.p_day, captures: 0, recording_seconds: 0 }));
      if (((row.recording_seconds as number | undefined) ?? 0) >= args.p_seconds_limit) return Response.json('recording');
      if ((row.captures as number) >= args.p_capture_limit) return Response.json('captures');
      row.captures = (row.captures as number) + 1;
      return Response.json('ok');
    }

    if (name === 'rpc/count_recording') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_seconds: number };
      let row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (!row) tables.usage_daily.push((row = { user_id: args.p_user_id, day: args.p_day, captures: 0, recording_seconds: 0 }));
      row.recording_seconds = ((row.recording_seconds as number | undefined) ?? 0) + args.p_seconds;
      return Response.json(row.recording_seconds);
    }

    if (name === 'rpc/claim_cover_generation') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const args = JSON.parse(body) as { p_user_id: string; p_day: string; p_limit: number };
      let row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (!row) tables.usage_daily.push((row = { user_id: args.p_user_id, day: args.p_day, captures: 0, cover_generations: 0 }));
      const used = (row.cover_generations as number | undefined) ?? 0;
      if (used >= args.p_limit) return Response.json(false);
      row.cover_generations = used + 1;
      return Response.json(true);
    }

    const table = tables[name];
    if (!table) return Response.json({ message: `no table ${name}` }, { status: 404 });
    const visible = (row: Row) => caller.role === 'service' || row.user_id === caller.id;
    const wantsRows = (request.headers.get('prefer') ?? '').includes('return=representation');

    if (request.method === 'GET') {
      const rows = table.filter((row) => visible(row) && matches(row, url.searchParams));
      const limit = Number(url.searchParams.get('limit') ?? rows.length);
      return Response.json(rows.slice(0, limit));
    }
    const patchOnly = USER_PATCH_ONLY[name];
    const mayPatch = patchOnly && request.method === 'PATCH' && Object.keys(JSON.parse(body) as Row).every((column) => patchOnly.includes(column));
    if (caller.role === 'user' && !mayPatch && (SERVER_ONLY_WRITES.has(name) || !USER_TABLES.has(name))) {
      return Response.json({ message: 'permission denied' }, { status: 403 });
    }
    if (request.method === 'POST') {
      const rows = ([] as Row[]).concat(JSON.parse(body));
      const ignore = (request.headers.get('prefer') ?? '').includes('resolution=ignore-duplicates');
      const keys = url.searchParams.get('on_conflict')?.split(',') ?? KEYS[name] ?? [];
      const inserted: Row[] = [];
      // One save is a page of at most one guide (the unique index on in_guide). The whole request fails, as one statement does.
      if (name === 'item_relations') {
        const pages = rows.filter((row) => row.in_guide === true);
        const twice = pages.some((row) => [...table, ...pages].some((other) => other !== row && other.in_guide === true && other.child_item_id === row.child_item_id && other.parent_item_id !== row.parent_item_id));
        if (twice) return Response.json({ code: '23505', message: 'duplicate key value violates unique constraint "item_relations_one_guide_idx"' }, { status: 409 });
      }
      for (const row of rows) {
        if (caller.role === 'user' && row.user_id !== caller.id) return Response.json({ message: 'row-level security' }, { status: 403 });
        // A key the row does not carry is one the database makes up (a default id): it clashes with nothing.
        const clash = keys.length > 0 && keys.every((key) => row[key] !== undefined) && table.some((existing) => keys.every((key) => existing[key] === row[key]));
        if (clash && ignore) continue;
        if (clash) return Response.json({ message: 'duplicate key' }, { status: 409 });
        // The database stamps a new row; the stand-in does the same for the one table where it matters.
        const stored = name === 'items' ? { created_at: NOW.toISOString(), deleted_at: null, rewriting: false, hidden_in_areas: false, card_device_id: null, ...row } : { ...row };
        table.push(stored);
        inserted.push(stored);
      }
      return wantsRows ? Response.json(inserted, { status: 201 }) : new Response(null, { status: 201 });
    }
    if (request.method === 'DELETE') {
      const gone = table.filter((row) => visible(row) && matches(row, url.searchParams));
      tables[name] = table.filter((row) => !gone.includes(row));
      return new Response(null, { status: 204 });
    }
    if (request.method === 'PATCH') {
      const patch = JSON.parse(body) as Row;
      const rows = table.filter((row) => visible(row) && matches(row, url.searchParams));
      for (const row of rows) Object.assign(row, patch);
      return wantsRows ? Response.json(rows) : new Response(null, { status: 204 });
    }
    return Response.json({ message: 'method not supported by the stand-in' }, { status: 405 });
  };

  /**
   * Storage as the server key sees it (M15): signing an upload address for one path, putting a
   * file in directly, and asking whether a file is there. Nobody else gets any of it here: the
   * app's own uploads go straight from the phone and never pass through `capture`.
   */
  const duplicate = () => Response.json({ statusCode: '409', error: 'Duplicate', message: 'The resource already exists' }, { status: 400 });
  const storage = async (request: Request, url: URL): Promise<Response> => {
    if (who(request).role !== 'service') return Response.json({ statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' }, { status: 400 });
    if (state.storageStatus !== 200) return Response.json({ statusCode: String(state.storageStatus), error: 'storage trouble' }, { status: state.storageStatus });
    const rest = decodeURIComponent(url.pathname.replace('/storage/v1/object/', ''));
    if (rest.startsWith('upload/sign/')) {
      const path = rest.replace('upload/sign/', '');
      if (request.method !== 'POST') return new Response('unexpected request', { status: 599 });
      if (files.has(path)) return duplicate();
      signed.push(path);
      return Response.json({ url: `/object/upload/sign/${path}?token=signed-for-${signed.length}` });
    }
    // Storage says what a file was declared as when it was put there; a signed address checks nothing else.
    if (request.method === 'HEAD') return new Response(null, { status: files.has(rest) ? 200 : 400, headers: files.has(rest) ? { 'Content-Type': declared.get(rest) ?? 'image/jpeg' } : {} });
    if (request.method === 'POST') {
      if (files.has(rest)) return duplicate();
      files.add(rest);
      stored.set(rest, { type: request.headers.get('content-type') ?? '', bytes: (await request.arrayBuffer()).byteLength });
      return Response.json({ Key: rest });
    }
    return new Response('unexpected request', { status: 599 });
  };

  const openai = async (request: Request, body: string): Promise<Response> => {
    const { status = 200, delayMs = 0, body: build } = state.triage;
    if (delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delayMs);
        request.signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    }
    if (status !== 200) return Response.json({ error: { message: 'model unavailable' } }, { status });
    const prompt = body;
    const key = (name: string) => prompt.match(new RegExp(`(a\\d+): \\S+ ${name}`))?.[1] ?? 'a0';
    const output = build
      ? build(prompt)
      : { kind: 'note', areas: [{ key: key('Fun'), confidence: 0.86 }], new_area: null, reminder: { title: 'Buy groceries', due_date: '2026-12-26', due_time: '10:00' } };
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(output) }] }],
      usage: { input_tokens: 321, output_tokens: 45, total_tokens: 366 },
    });
  };

  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const binary = (request.headers.get('content-type') ?? '').startsWith('image/');
    const body = request.method === 'GET' || request.method === 'HEAD' || binary ? '' : await request.clone().text();
    calls.push({ request, body });
    const url = new URL(request.url);

    if (url.host === 'api.openai.com') return await openai(request, body);
    if (url.host === `sqs.${REGION}.amazonaws.com`) {
      return state.sqsStatus === 200 ? Response.json({ MessageId: 'message-1' }) : Response.json({ __type: 'com.amazonaws.sqs#QueueDoesNotExist' }, { status: state.sqsStatus });
    }
    if ((url.host === 'www.youtube.com' || url.host === 'www.tiktok.com') && url.pathname === '/oembed') {
      const { status = 200, delayMs = 0, title = 'What an agent harness actually does', author = 'Agent Lab' } = state.preview;
      if (delayMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, delayMs);
          request.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('aborted', 'AbortError'));
          });
        });
      }
      return status === 200 ? Response.json({ title, author_name: author, type: 'video' }) : new Response('not found', { status });
    }
    if (url.origin !== new URL(options.env?.SUPABASE_URL ?? SUPABASE_URL).origin) return new Response('unexpected host', { status: 599 });
    if (url.pathname === '/auth/v1/user') {
      const caller = who(request);
      return caller.role === 'user' ? Response.json({ id: caller.id, aud: 'authenticated' }) : Response.json({ message: 'invalid JWT' }, { status: 401 });
    }
    if (url.pathname.startsWith('/storage/v1/object/authenticated/')) {
      const caller = who(request);
      const path = url.pathname.replace('/storage/v1/object/authenticated/', '');
      const own = caller.role === 'user' && path.split('/')[1] === caller.id;
      return new Response(null, { status: own && files.has(path) ? 200 : 400 });
    }
    if (url.pathname.startsWith('/storage/v1/object/')) return await storage(request, url);
    if (url.pathname.startsWith('/rest/v1/')) return rest(request, body, url);
    return new Response('unexpected request', { status: 599 });
  }) as typeof fetch;

  const env = options.env ?? ENV;
  const deps: CaptureDeps = {
    env: { get: (name) => env[name] },
    fetch: fetchImpl,
    now: () => NOW,
    uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    triageTimeoutMs: options.triageTimeoutMs,
  };

  const to = (host: string) => calls.filter((call) => new URL(call.request.url).host === host);
  return {
    deps,
    tables,
    files,
    stored,
    signed,
    declared,
    calls,
    state,
    openaiCalls: () => to('api.openai.com'),
    sqsCalls: () => to(`sqs.${REGION}.amazonaws.com`),
  };
}

export function post(body: unknown, token: string | null = TOKEN_A, init: { method?: string; raw?: string; captureToken?: string } = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.captureToken) headers['x-capture-token'] = init.captureToken;
  const method = init.method ?? 'POST';
  return new Request(`${SUPABASE_URL}/functions/v1/capture`, {
    method,
    headers,
    body: method === 'GET' ? undefined : (init.raw ?? JSON.stringify(body)),
  });
}

export const note = (over: Record<string, unknown> = {}) => ({
  action: 'create',
  id: ITEM,
  captured_at: '2026-12-24T14:59:58.000Z',
  timezone: 'America/New_York',
  type: 'note',
  text: 'Hot pot night: napa cabbage, enoki, thin-sliced beef. Buy groceries Saturday morning.',
  ...over,
});

export const shot = (over: Record<string, unknown> = {}) => ({
  action: 'create',
  id: ITEM,
  captured_at: '2026-12-24T14:59:58.000Z',
  timezone: 'America/New_York',
  type: 'screenshot',
  original: { name: 'Screenshot Dec 24.png', mime: 'image/jpeg', bytes: 412_345, width: 900, height: 1948 },
  triage_image: 'QUJDRA==',
  ...over,
});

export const link = (url: string, over: Record<string, unknown> = {}) => ({
  action: 'create',
  id: ITEM,
  captured_at: '2026-12-24T14:59:58.000Z',
  timezone: 'America/New_York',
  type: 'article',
  url,
  ...over,
});

/** As the share card calls: the project's publishable key and the phone's capture token, no session. */
export const share = (body: unknown, captureToken: string = CAPTURE_TOKEN) => post(body, null, { captureToken });

/** Collects everything written to the console while `run` is in flight. */
export async function withConsole<T>(run: () => Promise<T>): Promise<{ result: T; output: string }> {
  const lines: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  const capture = (...parts: unknown[]) => void lines.push(parts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join(' '));
  Object.assign(console, { log: capture, error: capture, warn: capture, info: capture });
  try {
    return { result: await run(), output: lines.join('\n') };
  } finally {
    Object.assign(console, original);
  }
}
