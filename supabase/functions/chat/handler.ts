// chat: every question asked on the Ask screen is answered here (PRD 6.3 to 6.5, 10.2).
//
//   send     answer one message of a conversation, as a stream
//   suggest  three starter questions from recent saves
//
// Who the caller is comes from Supabase Auth, never from the request body. The saves are read
// and the conversation is written with the caller's own token, so row-level security applies to
// everything the model can reach. The server key is used for one thing: the daily counters.
//
// The model works through tools (tools.ts). Three rules are enforced here in code and do not
// depend on the model following its instructions:
//   - context chips: every search is cut down to them, and a save outside them is neither read
//     out to the model nor shown as a card;
//   - source labels: "Not from your saves" and "From the web" are placed by `answerFlow`;
//   - location: it arrives with one question, is used for that answer, and is written to no
//     table and no log line.
//
// Nothing a person saved or asked is logged: log lines carry ids, statuses and setting names only.
import { createOpenAI } from '@ai-sdk/openai';
import { createUIMessageStreamResponse, isStepCount, type LanguageModel, type ModelMessage, streamText, type ToolSet } from 'ai';

import { callerKind } from '../_shared/caller.ts';
import { reindexJob } from '../_shared/job-message.ts';
import { loadQueue, type Queue, queueJob } from '../_shared/queue.ts';
import { restClient, type Rest, type Row } from '../_shared/rest.ts';
import { firstKey, isLocalUrl } from '../_shared/settings.ts';
import {
  answerFlow,
  type AskPart,
  type Card,
  ChatRequest,
  type ChatSend,
  chipsToFilters,
  createTextCleaner,
  partsAsText,
  QUESTIONS_PER_DAY,
  saveMeta,
  sentenceCaseTitle,
  shownCards,
  type StarterChip,
  type Step,
  storableParts,
  WEB_SEARCHES_PER_DAY,
  type WebSource,
} from '../_shared/shared/ask.ts';
import { languageOf } from '../_shared/shared/language.ts';
import { localDate } from '../_shared/shared/dates.ts';
import { fakeChatStep, fakeConversationTitle, fakeEmbedding, fakeSuggestions } from '../_shared/shared/fake-ai.ts';
import { EMBEDDING_DIMENSIONS, MODELS } from '../_shared/shared/models.ts';
import { embed, respondJson } from '../_shared/shared/openai.ts';
import { chatSystemPrompt, CONVERSATION_TITLE_SCHEMA, conversationTitlePrompt, STARTER_CHIPS_SCHEMA, suggestionChipsPrompt } from '../_shared/shared/prompts.ts';
import { stepModel } from './fake-model.ts';
import { type Area, chatTools, claimWebSearch, newRun, type Outcome, type Save, type ToolContext } from './tools.ts';

export type ChatDeps = {
  env: { get(name: string): string | undefined };
  fetch: typeof fetch;
  now: () => Date;
  uuid: () => string;
  /** Keeps work alive after the response has ended: the answer is saved even when the person stops it. */
  background: (work: Promise<unknown>) => void;
  /** A model to answer with instead of the configured one. Tests script it. */
  model?: () => LanguageModel;
  /** How long the stand-in model waits between words. */
  fakeDelayMs?: number;
};

/** A photo is the largest thing a question can carry. */
const MAX_BODY_CHARS = 6_000_000;
/** The model may search, read and act this many times before it has to answer. */
const MAX_STEPS = 8;
/** How much of a conversation goes back to the model. */
const HISTORY_MESSAGES = 24;
const STAND_IN_DELAY_MS = 30;
const STAND_IN_SLOW_MS = 260;
const TITLE_MAX = 40;
const SUMMARY_MAX = 60;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

type Settings = {
  supabaseUrl: string;
  serverKey: string;
  publishableKey: string;
  ai: { mode: 'fake' } | { mode: 'openai'; apiKey: string };
  /**
   * Where Ask's edits send the save to be chunked again (M18), read as `capture` reads it. Null when
   * it is not configured: Ask still answers, and an edit is refused.
   */
  queue: Queue | null;
  queueMissing: string[];
};

function loadSettings(env: ChatDeps['env'], request: Request): Settings | { missing: string[] } {
  const supabaseUrl = env.get('SUPABASE_URL')?.replace(/\/+$/, '');
  const serverKey = firstKey(env.get('SUPABASE_SECRET_KEYS')) ?? env.get('SUPABASE_SERVICE_ROLE_KEY');
  const publishableKey = firstKey(env.get('SUPABASE_PUBLISHABLE_KEYS')) ?? env.get('SUPABASE_ANON_KEY') ?? request.headers.get('apikey') ?? undefined;
  // The stand-in model exists for this machine only. On a hosted project the switch does nothing.
  const fakeAi = isLocalUrl(supabaseUrl) && env.get('SCRIBE_AI') === 'fake';
  const openaiKey = env.get('OPENAI_API_KEY');

  const missing = [!supabaseUrl && 'SUPABASE_URL', !serverKey && 'SUPABASE_SECRET_KEYS', !publishableKey && 'SUPABASE_PUBLISHABLE_KEYS', !fakeAi && !openaiKey && 'OPENAI_API_KEY'].filter(
    (name): name is string => typeof name === 'string',
  );
  if (missing.length > 0) return { missing };
  const queue = loadQueue(env, supabaseUrl);
  return {
    supabaseUrl: supabaseUrl!,
    serverKey: serverKey!,
    publishableKey: publishableKey!,
    ai: fakeAi ? { mode: 'fake' } : { mode: 'openai', apiKey: openaiKey! },
    queue: 'missing' in queue ? null : queue,
    queueMissing: 'missing' in queue ? queue.missing : [],
  };
}

type Context = { settings: Settings; deps: ChatDeps; userId: string; user: Rest; server: Rest };

export async function handleChat(request: Request, deps: ChatDeps): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'method not allowed' }, 405, { Allow: 'POST' });

  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return json({ error: 'unauthorized' }, 401);

  const settings = loadSettings(deps.env, request);
  if ('missing' in settings) {
    // Names only. Values never reach the log.
    console.error('chat is missing settings', { missing: settings.missing });
    return json({ error: 'chat is not configured' }, 500);
  }

  // The platform's JWT check lets a project key through as well as a session. Auth decides who this is.
  // Whose session it is, the app's own or one of an app the person connected, is asked beside it.
  const kind = callerKind(settings, deps.fetch, token);
  let userId: string | undefined;
  try {
    const who = await deps.fetch(`${settings.supabaseUrl}/auth/v1/user`, { headers: { apikey: settings.publishableKey, Authorization: `Bearer ${token}` } });
    if (who.ok) userId = ((await who.json()) as { id?: unknown }).id as string | undefined;
    else await who.body?.cancel();
  } catch (error) {
    console.error('could not reach Auth', { name: (error as Error).name });
    return json({ error: 'try again' }, 503);
  }
  if (typeof userId !== 'string' || !/^[0-9a-f-]{36}$/i.test(userId)) return json({ error: 'unauthorized' }, 401);
  // Auth says the same of a token its OAuth server gave to an app the person connected. Such an
  // app reads through `mcp` and does nothing else (_shared/caller.ts).
  const whose = await kind;
  if (whose === null) return json({ error: 'try again' }, 503);
  if (whose !== 'person') return json({ error: 'forbidden' }, 403);

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) return json({ error: 'invalid request' }, 400);
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'invalid request' }, 400);
  }
  const parsed = ChatRequest.safeParse(body);
  if (!parsed.success) return json({ error: 'invalid request' }, 400);

  const context: Context = { settings, deps, userId, user: restClient(settings, deps.fetch, { token }), server: restClient(settings, deps.fetch, 'server') };
  try {
    return parsed.data.action === 'suggest' ? await suggest(context) : await send(context, parsed.data, request.signal);
  } catch (error) {
    console.error('chat failed', { action: parsed.data.action, name: (error as Error).name });
    return json({ error: 'try again' }, 500);
  }
}

// ------------------------------------------------------------------ suggest

const clip = (value: string, length: number) => (value.length <= length ? value : `${value.slice(0, length - 1).trimEnd()}…`);

async function suggest({ settings, deps, user, userId }: Context): Promise<Response> {
  const recent = await user.select('items?status=eq.ready&deleted_at=is.null&select=id,title,type&order=captured_at.desc&limit=12');
  const saves = recent.rows.flatMap((row) => (typeof row.title === 'string' && row.title ? [{ title: row.title, type: String(row.type), area: null }] : []));
  if (saves.length === 0) return json({ chips: [] });
  // The same three every time for the same saves, when the model is the stand-in or cannot be reached.
  const fallback = () => json({ chips: fakeSuggestions(saves) });
  if (settings.ai.mode === 'fake') return fallback();
  try {
    const profile = await user.select(`profiles?id=eq.${userId}&select=settings`);
    const prompt = suggestionChipsPrompt(saves, languageOf((profile.rows[0] as { settings?: { language?: unknown } | null } | undefined)?.settings));
    const { json: answer } = await respondJson({ apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: AbortSignal.timeout(8000) }, { model: MODELS.triage, ...prompt, schema: STARTER_CHIPS_SCHEMA, maxOutputTokens: 400 });
    const chips = ((answer as { chips?: unknown }).chips as StarterChip[] | undefined) ?? [];
    const clean = chips
      .filter((chip) => typeof chip?.emoji === 'string' && typeof chip?.label === 'string' && typeof chip?.question === 'string' && chip.label.trim() && chip.question.trim())
      .map((chip) => ({ emoji: chip.emoji.trim() || '🔖', label: clip(chip.label.trim(), 24), question: clip(chip.question.trim(), 200) }))
      // The same chip twice says nothing new.
      .filter((chip, index, all) => all.findIndex((other) => other.label.toLowerCase() === chip.label.toLowerCase()) === index)
      .slice(0, 3);
    return clean.length === 3 ? json({ chips: clean }) : fallback();
  } catch (error) {
    console.error('could not suggest questions', { name: (error as Error).name });
    return fallback();
  }
}

// ------------------------------------------------------------------ send

type Stored = { id: string; role: 'user' | 'assistant'; parts: AskPart[] };

const validZone = (zone: unknown): string | null => {
  if (typeof zone !== 'string' || !zone) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
};

async function send(context: Context, input: ChatSend, clientGone: AbortSignal): Promise<Response> {
  const { settings, deps, userId, user, server } = context;
  const now = deps.now();
  const conversationId = input.conversation_id.toLowerCase();
  const messageId = input.message.id.toLowerCase();
  const question = input.message.text;

  const [profile, areaRows, goalRows, factRows, conversationRows, messageRows] = await Promise.all([
    user.select(`profiles?id=eq.${userId}&select=timezone,settings`),
    user.select('areas?deleted_at=is.null&select=id,name,emoji,sort&order=sort.asc'),
    user.select('goals?active=is.true&select=text,sort&order=sort.asc&limit=20'),
    user.select('memory_facts?active=is.true&select=text&limit=40'),
    user.select(`conversations?id=eq.${conversationId}&select=id,title,context,deleted_at`),
    user.select(`messages?conversation_id=eq.${conversationId}&select=id,role,parts,created_at&order=created_at.asc&limit=200`),
  ]);
  if (!areaRows.ok || !conversationRows.ok || !messageRows.ok) return json({ error: 'try again' }, 503);

  const profileZone = validZone(profile.rows[0]?.timezone) ?? 'UTC';
  const language = languageOf((profile.rows[0] as { settings?: { language?: unknown } | null } | undefined)?.settings);
  const timeZone = validZone(input.timezone) ?? profileZone;
  const usageDay = localDate(now, profileZone);
  const conversation = conversationRows.rows[0] as { title?: string | null; context?: unknown; deleted_at?: string | null } | undefined;
  if (conversation?.deleted_at) return json({ error: 'conversation not found' }, 409);

  const counted = await server.rpc('claim_chat_usage', { p_user_id: userId, p_day: usageDay, p_field: 'chat_messages', p_limit: QUESTIONS_PER_DAY });
  if (!counted.ok) return json({ error: 'try again' }, 503);
  if (counted.data !== true) return json({ error: 'limit', limit: 'questions' }, 429);

  // The chips of a conversation are kept with it. A photo belongs to one question, so it is left out.
  const chips = input.chips.filter((chip) => chip.kind !== 'photo');
  if (!conversation) {
    // An id that is taken and cannot be seen belongs to someone else.
    const made = await user.insert('conversations', { id: conversationId, user_id: userId, context: { chips } });
    if (!made.ok) return json({ error: 'conversation not found' }, 409);
  } else if (JSON.stringify((conversation.context as { chips?: unknown } | null)?.chips ?? null) !== JSON.stringify(chips)) {
    await user.update(`conversations?id=eq.${conversationId}`, { context: { chips } });
  }

  const stored = messageRows.rows.map((row) => ({ id: String(row.id), role: row.role === 'assistant' ? 'assistant' : 'user', parts: Array.isArray(row.parts) ? (row.parts as AskPart[]) : [] }) as Stored);
  const asked = stored.findIndex((message) => message.id === messageId);
  let history = stored;
  if (asked >= 0) {
    // The same message again is "Try again": it is answered anew, and what followed it is replaced.
    history = stored.slice(0, asked);
    const replaced = stored.slice(asked + 1).map((message) => message.id);
    if (replaced.length > 0) await user.remove(`messages?conversation_id=eq.${conversationId}&id=in.(${replaced.join(',')})`);
  } else {
    const parts: AskPart[] = [{ type: 'text', text: question }];
    if (input.photo) parts.push({ type: 'data-photo', data: {} });
    const saved = await user.insert('messages', { id: messageId, user_id: userId, conversation_id: conversationId, role: 'user', parts });
    if (!saved.ok) return json({ error: 'conversation not found' }, 409);
  }

  const usage = await user.select(`usage_daily?user_id=eq.${userId}&day=eq.${usageDay}&select=web_searches`);
  const webLeft = Number(usage.rows[0]?.web_searches ?? 0) < WEB_SEARCHES_PER_DAY;
  // A scripted model and the stand-in never reach a provider, so their web search is a stand-in too.
  const standIn = settings.ai.mode === 'fake' || deps.model !== undefined;
  const openai = settings.ai.mode === 'openai' ? createOpenAI({ apiKey: settings.ai.apiKey, fetch: deps.fetch }) : null;

  const areas: Area[] = areaRows.rows.map((row) => ({ id: String(row.id), name: String(row.name), emoji: String(row.emoji ?? '') }));
  const location = input.location ? { lat: input.location.lat, lng: input.location.lng, place: input.location.place?.trim() || null } : null;
  const aiCall = settings.ai.mode === 'openai' ? { apiKey: settings.ai.apiKey, fetch: deps.fetch } : null;
  const queue = settings.queue;
  const tools: ToolContext = {
    user,
    server,
    userId,
    uuid: deps.uuid,
    timeZone,
    usageDay,
    areas,
    filters: chipsToFilters(chips, now, timeZone),
    scoped: chips.length > 0,
    location,
    web: !webLeft ? 'none' : standIn ? 'stand-in' : 'provider',
    // M18: the saves this conversation showed before, which Ask may edit, and the queue its edits use.
    shown: new Set(history.flatMap((message) => shownCards(message.parts).flatMap((card) => (card.item_id ? [card.item_id.toLowerCase()] : [])))),
    reindex: queue
      ? (itemId) => {
          const jobId = deps.uuid();
          return queueJob({ queue, server, fetch: deps.fetch, now: deps.now }, { id: jobId, userId, stage: 'reindex', subject: { item_id: itemId }, message: reindexJob(jobId, itemId, userId) });
        }
      : null,
    queueMissing: settings.queueMissing,
    embed: async (query) => {
      if (!aiCall) {
        const vector = fakeEmbedding(query, EMBEDDING_DIMENSIONS);
        return vector.some((value) => value !== 0) ? vector : null;
      }
      try {
        return (await embed({ ...aiCall, signal: AbortSignal.timeout(8000) }, MODELS.embedding, [query.slice(0, 2000)])).vectors[0];
      } catch (error) {
        // Search still works by words alone.
        console.error('could not embed the question', { name: (error as Error).name });
        return null;
      }
    },
  };
  const run = newRun();
  const toolSet: ToolSet = chatTools(tools, run);
  if (tools.web === 'provider' && openai) toolSet.web_search = openai.tools.webSearch({ searchContextSize: 'low' }) as ToolSet[string];

  const recent = history.slice(-HISTORY_MESSAGES);
  const lastAnswer = recent.findLast((message) => message.role === 'assistant');
  const messages: ModelMessage[] = recent.flatMap((message): ModelMessage[] => {
    const content = partsAsText(message.parts);
    return content ? [{ role: message.role, content }] : [];
  });
  messages.push({
    role: 'user',
    content: input.photo ? [{ type: 'text', text: question }, { type: 'file', data: input.photo.data, mediaType: input.photo.mime }] : question,
  });

  const model =
    deps.model?.() ??
    (openai
      ? openai(MODELS.chat)
      : stepModel(
          () =>
            fakeChatStep({
              question,
              today: localDate(now, timeZone),
              hasLocation: location !== null,
              hasPhoto: input.photo !== undefined,
              shown: lastAnswer ? shownCards(lastAnswer.parts) : [],
              results: run.results,
              items: chips.flatMap((chip) => (chip.kind === 'item' ? [chip.id.toLowerCase()] : [])),
            }),
          deps.fakeDelayMs ?? (/^slowly:/i.test(question) ? STAND_IN_SLOW_MS : STAND_IN_DELAY_MS),
        ));

  // ---------------------------------------------------------------- the stream

  const stop = new AbortController();
  if (clientGone.aborted) stop.abort();
  else clientGone.addEventListener('abort', () => stop.abort(), { once: true });

  let controller!: ReadableStreamDefaultController<Record<string, unknown>>;
  let open = true;
  const stream = new ReadableStream<Record<string, unknown>>({
    start: (streamController) => void (controller = streamController),
    // The person stopped the answer, or left. What was written so far is kept.
    cancel: () => {
      open = false;
      stop.abort();
    },
  });
  const emit = (chunk: Record<string, unknown>) => {
    if (!open) return;
    try {
      controller.enqueue(chunk);
    } catch {
      open = false;
    }
  };
  const close = () => {
    if (!open) return;
    open = false;
    try {
      controller.close();
    } catch {
      // Already closed by the other side.
    }
  };

  const answerId = deps.uuid();
  const parts: AskPart[] = [];
  const started = performance.now();
  const flow = answerFlow({ material: history.some((message) => message.role === 'assistant' && shownCards(message.parts).length > 0) });
  let ids = 0;
  let thought = false;
  let textOpen: { id: string; part: { type: 'text'; text: string } } | null = null;
  let done = false;
  let stopped = false;
  let failed = false;
  const waiting = new Map<string, string>();
  const counting: Promise<unknown>[] = [];

  const think = () => {
    if (thought) return;
    thought = true;
    const part: AskPart = { type: 'data-thought', data: { seconds: Math.max(1, Math.round((performance.now() - started) / 1000)) } };
    parts.push(part);
    emit(part);
  };
  const step = (data: Step, id = `s${++ids}`) => {
    const part: AskPart = { type: 'data-step', id, data };
    const at = parts.findIndex((entry) => entry.type === 'data-step' && entry.id === id);
    if (at >= 0) parts[at] = part;
    else parts.push(part);
    emit(part);
    return id;
  };
  // Links the model writes into its text are taken out as it streams (see createTextCleaner).
  let cleaner = createTextCleaner();
  const closeText = () => {
    if (!textOpen) return;
    emit({ type: 'text-end', id: textOpen.id });
    textOpen = null;
  };
  const show = (cards: readonly Card[]) => {
    if (cards.length === 0) return;
    closeText();
    think();
    for (const data of cards) {
      const part: AskPart = { type: 'data-card', id: `c${++ids}`, data };
      parts.push(part);
      emit(part);
    }
  };
  const emitText = (delta: string) => {
    if (!delta) return;
    if (!textOpen) {
      show(flow.text());
      think();
      textOpen = { id: `t${++ids}`, part: { type: 'text', text: '' } };
      parts.push(textOpen.part);
      emit({ type: 'text-start', id: textOpen.id });
    }
    textOpen.part.text += delta;
    emit({ type: 'text-delta', id: textOpen.id, delta });
  };
  const write = (raw: string) => emitText(cleaner.push(raw));
  const endText = () => {
    emitText(cleaner.flush());
    cleaner = createTextCleaner();
    closeText();
  };

  const apply = (toolCallId: string, outcome: Outcome) => {
    endText();
    const [first, ...rest] = outcome.steps ?? [];
    const pending = waiting.get(toolCallId);
    waiting.delete(toolCallId);
    if (first) step(first, pending);
    for (const next of rest) step(next);
    if (outcome.found) flow.found();
    if (outcome.plain) flow.plain();
    if (outcome.cards) flow.cards(outcome.cards);
    if (outcome.beyond) show(flow.beyond());
    if (outcome.web) show(flow.web(outcome.web));
    if (outcome.text) {
      write(outcome.text);
      endText();
      done = true;
    }
  };

  /** A step shown while a slower tool is still working. Its detail arrives with the result. */
  const WORKING: Record<string, Step> = {
    search_saves: { icon: 'search', label: 'Searching your saves', detail: null },
    web_search: { icon: 'globe', label: 'Searching the web', detail: null },
    nearby_places: { icon: 'loc', label: 'Checking where you are', detail: null },
  };
  const webSources = (output: unknown): WebSource[] => {
    const sources = (output as { sources?: unknown } | null)?.sources;
    return Array.isArray(sources) ? sources.flatMap((source) => (typeof source?.url === 'string' ? [{ url: source.url as string, title: typeof source.title === 'string' ? source.title : null }] : [])) : [];
  };

  const answer = async () => {
    emit({ type: 'start', messageId: answerId });
    try {
      const result = streamText({
        model,
        instructions: chatSystemPrompt({
          now,
          timeZone,
          place: location?.place ?? null,
          areas,
          goals: goalRows.rows.map((row) => String(row.text)),
          facts: factRows.rows.map((row) => String(row.text)),
          chips,
          webSearch: tools.web !== 'none',
          hasPhoto: input.photo !== undefined,
          language,
          locationMissing: input.location_wanted === true && location === null,
        }),
        messages,
        tools: toolSet,
        stopWhen: [isStepCount(MAX_STEPS), () => done],
        // The first step is a tool call: search, read, act, or say that the reply needs none of them.
        prepareStep: ({ stepNumber }) => (stepNumber === 0 ? { toolChoice: 'required' } : {}),
        abortSignal: stop.signal,
        maxRetries: 1,
        providerOptions: openai ? { openai: { store: false, reasoningEffort: 'low', reasoningSummary: null } } : undefined,
        // The default handler prints the error, which can quote the conversation.
        onError: () => undefined,
      });

      for await (const part of result.fullStream) {
        if (part.type === 'text-delta') write(part.text);
        else if (part.type === 'text-end') endText();
        else if (part.type === 'tool-call') {
          if (WORKING[part.toolName] && !waiting.has(part.toolCallId)) waiting.set(part.toolCallId, step(WORKING[part.toolName]));
        } else if (part.type === 'tool-result') {
          const outcome = run.outcomes.get(part.toolCallId);
          if (outcome) apply(part.toolCallId, outcome);
          else if (part.toolName === 'web_search') {
            // The provider ran the search itself. Its pages are listed at the end, under their own label.
            const sources = webSources(part.output);
            counting.push(claimWebSearch(tools).catch(() => false));
            apply(part.toolCallId, { web: sources, steps: [{ ...WORKING.web_search, detail: sources.length > 0 ? `${sources.length} ${sources.length === 1 ? 'result' : 'results'}` : null }] });
          }
        } else if (part.type === 'source') {
          if (part.sourceType === 'url') flow.web([{ url: part.url, title: part.title ?? null }]);
        } else if (part.type === 'tool-error') {
          console.error('a chat tool failed', { tool: part.toolName, name: (part.error as Error | undefined)?.name ?? 'Error' });
        } else if (part.type === 'error') {
          failed = true;
          console.error('the chat model failed', { name: (part.error as Error | undefined)?.name ?? 'Error', status: (part.error as { statusCode?: number } | undefined)?.statusCode ?? null });
        } else if (part.type === 'abort') {
          stopped = true;
        }
      }
    } catch (error) {
      if (!stop.signal.aborted) {
        failed = true;
        console.error('the chat answer failed', { name: (error as Error).name });
      }
    }
    if (stop.signal.aborted) stopped = true;
    endText();
    await Promise.all(counting);

    const wrote = () => parts.some((part) => part.type === 'text' || part.type === 'data-card');
    if (stopped) {
      const part: AskPart = { type: 'data-stopped', data: {} };
      parts.push(part);
      emit(part);
    } else if (!failed) {
      // An answer that rests on saves but shows none gets the rows of the saves it read.
      const fallback = [...run.read.values()].slice(0, 3).map((save: Save): Card => ({ kind: 'save', item_id: save.id, title: save.title, meta: saveMeta(save.area_tags, save.type), type: save.type, thumb_path: save.thumb_path }));
      show(flow.finish(fallback));
    }
    if (failed || (!stopped && !wrote())) {
      // Nothing is kept of an answer that failed: "Try again" asks the same message anew.
      emit({ type: 'error', errorText: 'Something went wrong.' });
      close();
      return;
    }

    const kept = parts.filter((part) => part.type !== 'text' || part.text.trim().length > 0);
    const saved = await user.insert('messages', { id: answerId, user_id: userId, conversation_id: conversationId, role: 'assistant', parts: storableParts(kept) });
    if (!saved.ok) console.error('could not save the answer', { conversation_id: conversationId, status: saved.status });
    emit({ type: 'finish' });
    close();

    // The drawer's two lines, once, after the first answer. The trigger moves updated_at either way.
    const words = kept.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n');
    let naming: Row = {};
    if (!conversation?.title && words) {
      try {
        const named =
          settings.ai.mode === 'openai'
            ? ((await respondJson({ apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: AbortSignal.timeout(10_000) }, { model: MODELS.triage, ...conversationTitlePrompt(question, words, language), schema: CONVERSATION_TITLE_SCHEMA, maxOutputTokens: 200 }))
                .json as { title?: unknown; summary?: unknown })
            : fakeConversationTitle(question, words);
        if (typeof named.title === 'string' && named.title.trim()) naming = { title: clip(sentenceCaseTitle(named.title.trim(), `${question}\n${words}`), TITLE_MAX), summary: typeof named.summary === 'string' ? clip(named.summary.trim(), SUMMARY_MAX) : null };
      } catch (error) {
        console.error('could not name the conversation', { conversation_id: conversationId, name: (error as Error).name });
      }
    }
    await user.update(`conversations?id=eq.${conversationId}`, { ...naming, updated_at: deps.now().toISOString() });
  };

  deps.background(
    answer().catch((error) => {
      console.error('chat failed after the response began', { conversation_id: conversationId, name: (error as Error).name });
      emit({ type: 'error', errorText: 'Something went wrong.' });
      close();
    }),
  );

  // deno-lint-ignore no-explicit-any
  return createUIMessageStreamResponse({ stream: stream as ReadableStream<any>, headers: { 'Cache-Control': 'no-store' } });
}
