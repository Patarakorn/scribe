// What Scribe knows about a person (PRD 11): facts and goals, and the three small questions
// asked of the small model around them.
//
//   memory        a new fact or goal: Scribe picks its emoji; a goal also queues the job that
//                 tags the saves and reminders that were there before it
//   tag_reminder  a reminder typed by hand: which goal, if any, it is a step toward
//   correction    a correction was just made: is there one fact worth offering to remember?
//
// `correction` never writes. It answers with at most one line, the app shows it, and only a tap
// on Remember saves it (through `memory`). Nothing about health, money, belief or the like is
// ever offered: what the person typed is checked before the model is asked, and the model's
// answer is checked again after.
//
// Nothing a person typed is logged: log lines carry ids, kinds and reasons only.
import { goalJob } from '../_shared/job-message.ts';
import type { CaptureCorrection, CaptureMemory } from '../_shared/shared/capture.ts';
import { fakeEmojiRaw, fakeFactRaw, fakeTagReminderRaw } from '../_shared/shared/fake-ai.ts';
import {
  addedAreas,
  DEFAULT_FACT_EMOJI,
  DEFAULT_GOAL_EMOJI,
  EMOJI_JSON_SCHEMA,
  FACT_JSON_SCHEMA,
  GOAL_KEY_JSON_SCHEMA,
  isSensitive,
  normalizeEmoji,
  normalizeFactOffer,
  normalizeGoalKey,
  repeatedAreas,
  repeatsCorrection,
} from '../_shared/shared/memory.ts';
import { MODELS } from '../_shared/shared/models.ts';
import { type InputPart, respondJson } from '../_shared/shared/openai.ts';
import { emojiPrompt, factPrompt, tagReminderPrompt } from '../_shared/shared/prompts.ts';
import type { Context } from './handler.ts';
import { userLanguage } from './language.ts';

type Row = Record<string, unknown>;
export type QueueGoal = (jobId: string, goalId: string, message: unknown) => Promise<boolean>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** These are asked while the person waits for a row or a toast, so none may take long. */
const ASK_TIMEOUT_MS = 6000;
const RECENT_CORRECTIONS = 20;

type Question = { name: string; prompt: { instructions: string; content: InputPart[] }; schema: Record<string, unknown>; fake: () => unknown; maxOutputTokens: number };

/** One short question for the small model. Null when it could not be answered; the reason goes to the log, the words never do. */
async function ask(context: Context, question: Question): Promise<unknown | null> {
  const { settings, deps } = context;
  if (settings.ai.mode === 'fake') return question.fake();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ASK_TIMEOUT_MS);
  try {
    const answer = await respondJson(
      { apiKey: settings.ai.apiKey, fetch: deps.fetch, signal: abort.signal },
      { model: MODELS.triage, instructions: question.prompt.instructions, content: question.prompt.content, schema: { name: question.name, schema: question.schema }, effort: 'none', maxOutputTokens: question.maxOutputTokens },
    );
    return answer.json;
  } catch (error) {
    // AiError messages carry a status and an error code only, never the prompt or the answer.
    const reason = abort.signal.aborted ? 'timed out' : error instanceof Error && error.name === 'AiError' ? error.message : 'request failed';
    console.error('the small model did not answer', { question: question.name, reason: reason.slice(0, 200) });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ memory

export async function memory(context: Context, input: CaptureMemory, queue: QueueGoal): Promise<Response> {
  const { user, userId, deps } = context;
  const table = input.kind === 'goal' ? 'goals' : 'memory_facts';
  // Sent again after a dropped connection: answer from what is stored.
  const stored = await user.select(`${table}?select=id,emoji,text&id=eq.${input.id}`);
  const fallback = input.kind === 'goal' ? DEFAULT_GOAL_EMOJI : DEFAULT_FACT_EMOJI;
  if (stored.rows[0]) return json({ id: input.id, emoji: stored.rows[0].emoji ?? fallback, text: stored.rows[0].text });

  const emoji = input.emoji
    ? normalizeEmoji({ emoji: input.emoji }, fallback)
    : normalizeEmoji(
        await ask(context, { name: 'emoji', prompt: emojiPrompt(input.kind, input.text), schema: EMOJI_JSON_SCHEMA, fake: () => fakeEmojiRaw(input.kind, input.text), maxOutputTokens: 60 }),
        fallback,
      );

  let row: Row;
  if (input.kind === 'goal') {
    // A new goal goes after the ones already there.
    const others = await user.select('goals?select=sort');
    const last = others.rows.reduce((max, goal) => Math.max(max, typeof goal.sort === 'number' ? goal.sort : 0), -1);
    row = { id: input.id, user_id: userId, emoji, text: input.text, active: true, sort: last + 1 };
  } else {
    row = { id: input.id, user_id: userId, emoji, text: input.text, source: input.source ?? 'stated', active: true };
  }
  const inserted = await user.insert(table, row, { ignoreDuplicates: 'id', returning: true });
  if (!inserted.ok) {
    console.error('could not save the line', { kind: input.kind, id: input.id, status: inserted.status });
    return json({ error: 'could not save' }, 500);
  }
  if (inserted.rows.length === 0) {
    // The same id arrived twice at once, or the id is someone else's.
    const again = await user.select(`${table}?select=id,emoji,text&id=eq.${input.id}`);
    return again.rows[0] ? json({ id: input.id, emoji: again.rows[0].emoji ?? fallback, text: again.rows[0].text }) : json({ error: 'conflict' }, 409);
  }

  if (input.kind === 'goal') {
    // The goal is saved either way. If the job cannot be queued, saves from now on are still tagged as they are read.
    const jobId = deps.uuid();
    await queue(jobId, input.id, goalJob(jobId, input.id, userId));
  }
  return json({ id: input.id, emoji, text: input.text });
}

// ------------------------------------------------------------------ tag_reminder

export async function tagReminder(context: Context, id: string): Promise<Response> {
  const { user } = context;
  const found = await user.select(`reminders?select=id,title,goal_id&id=eq.${id}&deleted_at=is.null`);
  const reminder = found.rows[0];
  if (!reminder) return json({ error: 'not found' }, 404);
  if (typeof reminder.goal_id === 'string') return json({ id, goal_id: reminder.goal_id });

  const goalRows = await user.select('goals?select=id,text,emoji&active=is.true&order=sort.asc');
  const goals = goalRows.rows.map((goal) => ({ id: String(goal.id), text: String(goal.text), emoji: (goal.emoji as string | null) ?? null }));
  const title = String(reminder.title ?? '').trim();
  if (goals.length === 0 || !title) return json({ id, goal_id: null });

  // The model sees g1, g2: never an id.
  const raw = await ask(context, { name: 'reminder_goal', prompt: tagReminderPrompt({ title, goals }), schema: GOAL_KEY_JSON_SCHEMA, fake: () => fakeTagReminderRaw({ title, goals }), maxOutputTokens: 60 });
  const goalId = normalizeGoalKey(raw, goals);
  if (!goalId) return json({ id, goal_id: null });
  // Only where none was set meanwhile: a goal the person picked wins.
  const tagged = await user.update(`reminders?id=eq.${id}&goal_id=is.null`, { goal_id: goalId }, true);
  if (tagged.rows.length > 0) return json({ id, goal_id: goalId });
  const now = await user.select(`reminders?select=goal_id&id=eq.${id}`);
  return json({ id, goal_id: (now.rows[0]?.goal_id as string | null | undefined) ?? null });
}

// ------------------------------------------------------------------ correction

const names = (value: unknown): string[] => {
  const areas = (value as { areas?: unknown } | null)?.areas;
  return Array.isArray(areas) ? areas.filter((name): name is string => typeof name === 'string') : [];
};
const viewOf = (value: unknown): string | null => {
  const view = (value as { view?: unknown } | null)?.view;
  return typeof view === 'string' ? view : null;
};

export async function correction(context: Context, input: CaptureCorrection): Promise<Response> {
  const { user } = context;
  const nothing = json({ offer: null });

  if (input.kind === 'answer') {
    const note = input.note ?? '';
    // About their health, money or the like: Scribe does not turn that into a fact, and does not send it anywhere to find out.
    if (isSensitive(note)) return nothing;
    const known = await knownFacts(context);
    const raw = await ask(context, {
      name: 'fact',
      prompt: factPrompt({ kind: 'answer', note, context: input.context ?? null, known, language: await userLanguage(context) }),
      schema: FACT_JSON_SCHEMA,
      fake: () => fakeFactRaw({ kind: 'answer', note, known }),
      maxOutputTokens: 120,
    });
    return json({ offer: normalizeFactOffer(raw, known) });
  }

  // A move or a "Show as…" change. Once is a fix for one save; the same one twice is a preference.
  const kind = input.kind;
  const recent = await user.select(`corrections?select=item_id,kind,before,after,created_at&kind=eq.${kind}&order=created_at.desc&limit=${RECENT_CORRECTIONS}`);
  const rows = [...recent.rows].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
  const made = rows.find((row) => row.item_id === input.item_id);
  const history = rows as { kind: string; before?: unknown; after?: unknown }[];
  if (!made || !repeatsCorrection({ kind, before: made.before, after: made.after }, history)) return nothing;
  // The Areas this move added that saves were added to before: an Area the save was in already is not the point.
  const moved = kind === 'area' ? repeatedAreas({ before: made.before, after: made.after }, history) : [];
  const movedTo = moved.map((name) => name.toLowerCase());

  // The saves this was done to, so the model can see what they have in common.
  const same = rows.filter((row) =>
    kind === 'area' ? addedAreas(row.before, row.after).some((name) => movedTo.includes(name.toLowerCase())) : viewOf(row.after) !== null && viewOf(row.after) === viewOf(made.after),
  );
  const ids = [...new Set(same.map((row) => row.item_id).filter((id): id is string => typeof id === 'string'))];
  const [titles, known] = await Promise.all([user.select(`items?select=id,title&id=in.(${ids.join(',')})&deleted_at=is.null`), knownFacts(context)]);
  const titleOf = (id: unknown) => {
    const title = titles.rows.find((row) => row.id === id)?.title;
    return typeof title === 'string' && title.trim() ? title.trim() : null;
  };
  const current = titleOf(input.item_id);
  // A save about something Scribe must not infer is not read for a preference either.
  if (current !== null && isSensitive(current)) return nothing;
  const change = (row: Row) => (kind === 'area' ? `${names(row.before).join(', ') || 'unfiled'} -> ${names(row.after).join(', ')}` : `${viewOf(row.before) ?? 'unset'} -> ${viewOf(row.after)}`);
  const examples = same.flatMap((row) => {
    const title = titleOf(row.item_id);
    return title && !isSensitive(title) ? [`${title}: ${change(row)}`] : [];
  });
  if (examples.length < 2) return nothing;

  const raw = await ask(context, {
    name: 'fact',
    prompt: factPrompt({ kind, examples, known, language: await userLanguage(context) }),
    schema: FACT_JSON_SCHEMA,
    fake: () => fakeFactRaw({ kind, title: current, after: kind === 'area' ? moved : viewOf(made.after), known }),
    maxOutputTokens: 120,
  });
  return json({ offer: normalizeFactOffer(raw, known) });
}

/** What the person already told Scribe, so nothing is offered twice. */
async function knownFacts(context: Context): Promise<string[]> {
  const facts = await context.user.select('memory_facts?select=text&active=is.true&order=created_at.asc');
  return facts.rows.map((row) => String(row.text ?? '')).filter(Boolean);
}
