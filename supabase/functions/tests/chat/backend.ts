// A small stand-in for everything `chat` talks to: Auth, the Data API with row-level security,
// the search functions and the small model that titles a conversation. It runs offline and
// records every request. The model that answers is the project's own stand-in, or a script.
import type { ChatDeps } from '../../chat/handler.ts';
import { stepModel } from '../../chat/fake-model.ts';
import { fakeKeywords, type FakeChatStep } from '../../_shared/shared/fake-ai.ts';
import { PUBLISHABLE_KEY, SECRET_KEY } from '../pipeline-ping/helpers.ts';

export { PUBLISHABLE_KEY, SECRET_KEY };
/** A local stack: the only place the stand-in model may answer. */
export const LOCAL_URL = 'http://kong:8000';
export const HOSTED_URL = 'https://project.supabase.co';
export const OPENAI_KEY = 'sk-test-openai-key-0123456789';
export const USER_A = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
export const USER_B = '11111111-2222-4333-8444-555555555555';
export const TOKEN_A = 'user-a.jwt.token';
export const TOKEN_B = 'user-b.jwt.token';
export const NOW = new Date('2026-12-24T15:00:00.000Z');
export const TODAY = '2026-12-24';

export const ENV: Record<string, string> = {
  SUPABASE_URL: LOCAL_URL,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SECRET_KEY }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: PUBLISHABLE_KEY }),
  SCRIBE_AI: 'fake',
  // Jobs (M18's reindex after an edit) go to the local queue, as on this machine.
  SCRIBE_QUEUE_MODE: 'local',
};

const hex = (n: number) => n.toString(16).padStart(2, '0');
export const areaId = (n: number) => `a00000${hex(n)}-0000-4000-8000-000000000000`;
export const itemId = (n: number) => `c00000${hex(n)}-0000-4000-8000-000000000000`;
export const conversationId = (n: number) => `d00000${hex(n)}-0000-4000-8000-000000000000`;
export const messageId = (n: number) => `e00000${hex(n)}-0000-4000-8000-000000000000`;

export const TRAVEL = areaId(4);
export const FUN = areaId(3);
export const BUILDING = areaId(6);
export const TOKYO1 = itemId(1);
export const TOKYO2 = itemId(2);
export const RAIL = itemId(5);
export const GROCERY = itemId(7);
export const HARNESS = itemId(9);
export const SECRET = itemId(40);
export const HIBIYA = { lat: 35.6738, lng: 139.7595, accuracy: 18, place: 'Hibiya, Tokyo' };

type Row = Record<string, unknown>;
// M18: Ask edits a save's write-up (items) and keeps what it said before (item_revisions), with the person's token.
const USER_WRITES = new Set(['conversations', 'messages', 'reminders', 'reminder_areas', 'corrections', 'items', 'item_revisions']);

const save = (n: number, user: string, type: string, title: string, about: string, day: string, more: Row = {}): Row => ({
  id: itemId(n),
  user_id: user,
  type,
  status: 'ready',
  view: 'article',
  title,
  dek: about,
  about,
  raw_text: `${title}\n\n${about}`,
  article: { marks: [] },
  source_url: null,
  thumb_path: `${user}/${itemId(n)}/thumb.jpg`,
  duration_seconds: null,
  context_note: null,
  captured_at: `${day}T17:00:00.000Z`,
  deleted_at: null,
  ...more,
});

export type Backend = ReturnType<typeof backend>;

export function backend(options: { env?: Record<string, string>; steps?: FakeChatStep[]; fakeDelayMs?: number } = {}) {
  const env = options.env ?? ENV;
  const tables: Record<string, Row[]> = {
    profiles: [
      { id: USER_A, user_id: USER_A, timezone: 'America/New_York' },
      { id: USER_B, user_id: USER_B, timezone: 'UTC' },
    ],
    areas: [
      { id: FUN, user_id: USER_A, name: 'Fun', emoji: '🎈', sort: 2, deleted_at: null },
      { id: TRAVEL, user_id: USER_A, name: 'Travel', emoji: '✈️', sort: 3, deleted_at: null },
      { id: BUILDING, user_id: USER_A, name: 'Building', emoji: '🛠️', sort: 5, deleted_at: null },
      { id: areaId(9), user_id: USER_B, name: 'Secret Plans', emoji: '🕵️', sort: 0, deleted_at: null },
    ],
    goals: [{ id: 'g1', user_id: USER_A, text: 'Eat well in Tokyo without the lines', emoji: '🍜', active: true }],
    memory_facts: [{ id: 'f1', user_id: USER_A, text: 'Planning a trip to Japan in January', emoji: '🗾', active: true }],
    items: [
      save(1, USER_A, 'reel', 'Six counters worth the wait in Tokyo', 'Where to eat in Tokyo: six places on two train lines.', '2026-12-12'),
      save(2, USER_A, 'reel', 'Tsukemen, explained in ninety seconds', 'How to eat tsukemen in Tokyo.', '2026-12-08'),
      save(3, USER_A, 'reel', 'Where Ebisu eats after midnight', 'Late places to eat in Tokyo.', '2026-11-30'),
      save(4, USER_A, 'reel', 'Old-school coffee shops for slow mornings', 'Where to eat breakfast in Tokyo.', '2026-10-27'),
      save(5, USER_A, 'document', 'Rail passes: what each one covers', 'A rail pass fare table for Tokyo and beyond.', '2026-12-06'),
      save(7, USER_A, 'screenshot', 'Hot pot night: the shopping list', 'The grocery list for hot pot night.', '2026-12-18', { view: 'list' }),
      save(9, USER_A, 'video', 'What an agent harness actually does', 'A YouTube video about the agent harness.', '2026-12-15', {
        source_url: 'https://youtube.com/watch?v=h4rness',
        duration_seconds: 840,
        article: { marks: [{ time: 42, label: 'The loop' }, { time: 134, label: 'Tools' }] },
      }),
      save(10, USER_A, 'chat', 'Permissions: prompt or harness?', 'The AI chat about the agent talk.', '2026-12-16'),
      save(40, USER_B, 'reel', 'Secret places to eat in Tokyo', 'Where to eat in Tokyo, privately.', '2026-12-20'),
    ],
    item_areas: [
      ...[1, 2, 3, 4, 5].map((n) => ({ item_id: itemId(n), area_id: TRAVEL, user_id: USER_A })),
      { item_id: GROCERY, area_id: FUN, user_id: USER_A },
      { item_id: HARNESS, area_id: BUILDING, user_id: USER_A },
      { item_id: itemId(10), area_id: BUILDING, user_id: USER_A },
      { item_id: SECRET, area_id: areaId(9), user_id: USER_B },
    ],
    actionables: ['Thin-sliced ribeye, 1 lb', 'Napa cabbage', 'Enoki mushrooms', 'Firm tofu', 'Udon noodles', 'Scallions', 'Sesame dipping sauce', 'Chili crisp'].map((text, ord) => ({
      id: `b00000${hex(ord + 1)}-0000-4000-8000-000000000000`,
      item_id: GROCERY,
      user_id: USER_A,
      ord,
      text,
      detail: null,
      done: ord === 0,
    })),
    places: [
      ['Sushi Nami', 'Yurakucho, under the tracks', 35.6751, 139.7633],
      ['Tsukemen Roku', 'Shinjuku, west exit', 35.6909, 139.6983],
      ['Yakitori Sumi', 'Ebisu', 35.6467, 139.7101],
      ['Curry Hatch', 'Shimokitazawa', 35.6617, 139.6681],
      ['Kissa Lune', 'Jimbocho', 35.6959, 139.7577],
      ['Onigiri Tomo', 'Asakusa', 35.7148, 139.7967],
      // Shown in the reel and never named: in the save's list, on no map.
      ['A standing soba stall', 'Named only as “by the station”', null, null],
    ].map(([name, neighborhood, lat, lng], ord) => ({ id: `f00000${hex(ord + 1)}-0000-4000-8000-000000000000`, item_id: TOKYO1, user_id: USER_A, ord, name, neighborhood, note: null, address: null, lat, lng, geocode_status: lat === null ? 'not_found' : 'found' })),
    reminders: [],
    reminder_areas: [],
    conversations: [],
    messages: [],
    corrections: [],
    usage_daily: [],
    item_revisions: [],
    job_log: [],
  };
  const calls: { request: Request; body: string }[] = [];
  const modelCalls: { tools: string[]; prompt: string }[] = [];
  const state = { titleStatus: 200, sqsStatus: 200 };
  let counter = 0;
  let clock = 0;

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
      if (condition.startsWith('eq.')) {
        if (String(value) !== condition.slice(3)) return false;
      } else if (condition.startsWith('neq.')) {
        if (String(value) === condition.slice(4)) return false;
      } else if (condition.startsWith('in.(')) {
        const wanted = condition.slice(4, -1).split(',').map((part) => part.replace(/^"|"$/g, ''));
        if (!wanted.includes(String(value))) return false;
      } else if (condition === 'is.null') {
        if (value !== null) return false;
      } else if (condition === 'not.is.null') {
        if (value === null) return false;
      } else if (condition === 'is.true') {
        if (value !== true) return false;
      } else if (condition === 'is.false') {
        if (value !== false) return false;
      } else {
        throw new Error(`the stand-in backend does not know the filter ${column}=${condition}`);
      }
    }
    return true;
  };

  const areasOf = (item: Row) => tables.item_areas.filter((link) => link.item_id === item.id).map((link) => link.area_id as string);
  const inFilters = (item: Row, args: Row) => {
    const list = (name: string) => (Array.isArray(args[name]) ? (args[name] as string[]) : null);
    const areas = list('area_ids');
    const types = list('types');
    const ids = list('item_ids');
    if (areas && !areasOf(item).some((area) => areas.includes(area))) return false;
    if (types && !types.includes(item.type as string)) return false;
    if (ids && !ids.includes(item.id as string)) return false;
    if (args.saved_after && String(item.captured_at) < String(args.saved_after)) return false;
    if (args.saved_before && !(String(item.captured_at) < String(args.saved_before))) return false;
    return true;
  };

  const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
    const rad = (value: number) => (value * Math.PI) / 180;
    const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
  };

  const rpc = (name: string, caller: ReturnType<typeof who>, args: Row): Response => {
    if (name === 'claim_chat_usage') {
      if (caller.role !== 'service') return Response.json({ message: 'permission denied' }, { status: 403 });
      const field = args.p_field as string;
      let row = tables.usage_daily.find((entry) => entry.user_id === args.p_user_id && entry.day === args.p_day);
      if (!row) tables.usage_daily.push((row = { user_id: args.p_user_id, day: args.p_day, chat_messages: 0, web_searches: 0 }));
      const used = (row[field] as number | undefined) ?? 0;
      if (used >= (args.p_limit as number)) return Response.json(false);
      row[field] = used + 1;
      return Response.json(true);
    }
    if (caller.role !== 'user') return Response.json({ message: 'permission denied' }, { status: 403 });
    const mine = tables.items.filter((item) => item.user_id === caller.id && item.status === 'ready' && item.deleted_at === null);
    if (name === 'hybrid_search') {
      if (args.query_embedding !== null && (!Array.isArray(args.query_embedding) || args.query_embedding.length !== 1536)) return Response.json({ message: 'expected 1536 dimensions' }, { status: 400 });
      const words = fakeKeywords(String(args.query_text));
      const hits = mine
        .filter((item) => inFilters(item, args))
        .map((item) => {
          const text = new Set(fakeKeywords(`${item.title} ${item.about}`));
          return { item, score: words.filter((word) => text.has(word)).length };
        })
        .filter((hit) => hit.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, (args.match_count as number | undefined) ?? 8)
        .map((hit) => ({ item_id: hit.item.id, score: hit.score, similarity: hit.score / Math.max(words.length, 1), snippet: hit.item.about, t_start_seconds: null }));
      return Response.json(hits);
    }
    if (name === 'nearby_places') {
      const here = { lat: args.lat as number, lng: args.lng as number };
      const rows = tables.places
        .filter((place) => place.user_id === caller.id && place.lat !== null && !place.removed_at && mine.some((item) => item.id === place.item_id))
        .map((place) => ({ place_id: place.id, item_id: place.item_id, name: place.name, neighborhood: place.neighborhood, note: place.note, place_lat: place.lat, place_lng: place.lng, distance_m: metres(here, { lat: place.lat as number, lng: place.lng as number }) }))
        .filter((place) => place.distance_m <= ((args.radius_m as number | undefined) ?? 50000))
        .sort((a, b) => a.distance_m - b.distance_m);
      return Response.json(rows.slice(0, (args.match_count as number | undefined) ?? 10).map((row) => ({ ...row, total_count: rows.length })));
    }
    return Response.json({ message: `no function ${name}` }, { status: 404 });
  };

  const rest = (request: Request, body: string, url: URL): Response => {
    const caller = who(request);
    if (caller.role === 'none') return Response.json({ message: 'no access' }, { status: 401 });
    const name = url.pathname.replace('/rest/v1/', '');
    if (name.startsWith('rpc/')) return rpc(name.slice(4), caller, JSON.parse(body) as Row);

    const table = tables[name];
    if (!table) return Response.json({ message: `no table ${name}` }, { status: 404 });
    const visible = (row: Row) => caller.role === 'service' || row.user_id === caller.id;
    const prefer = request.headers.get('prefer') ?? '';

    if (request.method === 'GET' || request.method === 'HEAD') {
      let rows = table.filter((row) => visible(row) && matches(row, url.searchParams));
      const order = url.searchParams.get('order');
      if (order) {
        const [column, direction] = order.split('.');
        rows = [...rows].sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : 1) * (direction === 'desc' ? -1 : 1));
      }
      const total = rows.length;
      const limit = Number(url.searchParams.get('limit') ?? rows.length);
      const headers = prefer.includes('count=exact') ? { 'content-range': `0-${Math.max(Math.min(limit, total) - 1, 0)}/${total}` } : undefined;
      return Response.json(rows.slice(0, limit), { headers });
    }
    if (caller.role === 'user' && !USER_WRITES.has(name)) return Response.json({ message: 'permission denied' }, { status: 403 });
    if (request.method === 'POST') {
      const rows = ([] as Row[]).concat(JSON.parse(body));
      for (const row of rows) {
        if (caller.role === 'user' && row.user_id !== caller.id) return Response.json({ message: 'row-level security' }, { status: 403 });
        if (row.id && table.some((existing) => existing.id === row.id)) return Response.json({ message: 'duplicate key' }, { status: 409 });
        if (name === 'messages' && !tables.conversations.some((entry) => entry.id === row.conversation_id && entry.user_id === row.user_id)) {
          return Response.json({ message: 'foreign key' }, { status: 409 });
        }
      }
      // Each row gets its own instant, in the order written, as the database's clock would give.
      for (const row of rows) table.push(name === 'messages' ? { created_at: new Date(NOW.getTime() + ++clock).toISOString(), ...row } : { ...row });
      return prefer.includes('return=representation') ? Response.json(rows, { status: 201 }) : new Response(null, { status: 201 });
    }
    if (request.method === 'PATCH') {
      const patch = JSON.parse(body) as Row;
      const rows = table.filter((row) => visible(row) && matches(row, url.searchParams));
      for (const row of rows) Object.assign(row, patch);
      return prefer.includes('return=representation') ? Response.json(rows) : new Response(null, { status: 204 });
    }
    if (request.method === 'DELETE') {
      const gone = table.filter((row) => visible(row) && matches(row, url.searchParams));
      tables[name] = table.filter((row) => !gone.includes(row));
      return new Response(null, { status: 204 });
    }
    return Response.json({ message: 'method not supported by the stand-in' }, { status: 405 });
  };

  const openai = (body: string): Response => {
    if (state.titleStatus !== 200) return Response.json({ error: { message: 'model unavailable' } }, { status: state.titleStatus });
    const asked = JSON.parse(body) as { input?: unknown };
    if (Array.isArray(asked.input) && typeof asked.input[0] === 'string') {
      return Response.json({ data: asked.input.map((_, index) => ({ index, embedding: Array.from({ length: 1536 }, (_, n) => (n === 0 ? 1 : 0)) })), usage: { total_tokens: 4 } });
    }
    if (typeof asked.input === 'string') return Response.json({ data: [{ index: 0, embedding: Array.from({ length: 1536 }, (_, n) => (n === 0 ? 1 : 0)) }], usage: { total_tokens: 4 } });
    return Response.json({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ title: 'Eating in Tokyo', summary: 'Six places from four reels' }) }] }],
      usage: { input_tokens: 120, output_tokens: 12, total_tokens: 132 },
    });
  };

  const fetchImpl = (async (input: Request | URL | string, init?: RequestInit) => {
    const request = new Request(input, init);
    const body = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.clone().text();
    calls.push({ request, body });
    const url = new URL(request.url);
    if (url.host === 'api.openai.com') return openai(body);
    // The queue (M18: an edit has the save chunked again). The status is the test's to set.
    if (url.host.startsWith('sqs.')) return state.sqsStatus === 200 ? Response.json({ MessageId: 'message-1' }) : Response.json({ __type: 'com.amazonaws.sqs#QueueDoesNotExist' }, { status: state.sqsStatus });
    if (url.origin !== new URL(env.SUPABASE_URL ?? LOCAL_URL).origin) return new Response('unexpected host', { status: 599 });
    if (url.pathname === '/auth/v1/user') {
      const caller = who(request);
      return caller.role === 'user' ? Response.json({ id: caller.id, aud: 'authenticated' }) : Response.json({ message: 'invalid JWT' }, { status: 401 });
    }
    if (url.pathname.startsWith('/rest/v1/')) return rest(request, body, url);
    return new Response('unexpected request', { status: 599 });
  }) as typeof fetch;

  const waiting: Promise<unknown>[] = [];
  const steps = options.steps ? [...options.steps] : null;
  const deps: ChatDeps = {
    env: { get: (name) => env[name] },
    fetch: fetchImpl,
    now: () => NOW,
    uuid: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`,
    background: (work) => void waiting.push(work.catch(() => undefined)),
    fakeDelayMs: options.fakeDelayMs ?? 0,
    // A script, when the test gives one. Otherwise the handler picks its own model.
    model: steps
      ? () =>
          stepModel((call) => {
            modelCalls.push({ tools: (call.tools ?? []).map((tool) => tool.name), prompt: JSON.stringify(call.prompt) });
            return steps.shift() ?? {};
          }, options.fakeDelayMs ?? 0)
      : undefined,
  };

  const to = (path: string) => calls.filter((call) => new URL(call.request.url).pathname.includes(path));
  return {
    deps,
    tables,
    calls,
    modelCalls,
    state,
    /** Everything `chat` left running after the response ended. */
    settled: async () => {
      while (waiting.length > 0) await waiting.shift();
    },
    restCalls: () => to('/rest/v1/'),
    rpcCalls: (name: string) => to(`/rest/v1/rpc/${name}`).map((call) => JSON.parse(call.body) as Row),
    openaiCalls: () => calls.filter((call) => new URL(call.request.url).host === 'api.openai.com'),
  };
}

export function post(body: unknown, token: string | null = TOKEN_A, init: { method?: string; raw?: string; signal?: AbortSignal; url?: string } = {}): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', apikey: PUBLISHABLE_KEY };
  if (token) headers.Authorization = `Bearer ${token}`;
  const method = init.method ?? 'POST';
  return new Request(`${init.url ?? LOCAL_URL}/functions/v1/chat`, { method, headers, body: method === 'GET' ? undefined : (init.raw ?? JSON.stringify(body)), signal: init.signal });
}

export const ask = (text: string, over: Record<string, unknown> = {}) => ({
  action: 'send',
  conversation_id: conversationId(1),
  message: { id: messageId(1), text },
  chips: [],
  timezone: 'America/New_York',
  ...over,
});

type Chunk = Record<string, any>;
export type Answer = { chunks: Chunk[]; messageId: string | null; steps: Chunk[]; cards: Chunk[]; text: string; order: string[]; stopped: boolean; thought: number | null };

/** Reads the whole stream and lays it out the way the thread would. */
export async function read(response: Response): Promise<Answer> {
  const raw = await response.text();
  const chunks = raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice(6)) as Chunk);
  const steps = new Map<string, Chunk>();
  const cards: Chunk[] = [];
  const order: string[] = [];
  let text = '';
  for (const chunk of chunks) {
    if (chunk.type === 'data-step') steps.set(chunk.id, chunk.data);
    if (chunk.type === 'data-card') {
      cards.push(chunk.data);
      order.push(chunk.data.kind === 'label' ? `label:${chunk.data.text}` : chunk.data.kind);
    }
    if (chunk.type === 'text-start') order.push('text');
    if (chunk.type === 'text-delta') text += chunk.delta;
  }
  return {
    chunks,
    messageId: chunks.find((chunk) => chunk.type === 'start')?.messageId ?? null,
    steps: [...steps.values()],
    cards,
    text,
    order,
    stopped: chunks.some((chunk) => chunk.type === 'data-stopped'),
    thought: chunks.find((chunk) => chunk.type === 'data-thought')?.data.seconds ?? null,
  };
}

export { withConsole } from '../capture/backend.ts';
