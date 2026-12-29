// GENERATED from packages/shared/src/understand.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Understand: the full read of a save (PRD 10.3). One structured answer from the model, mapped
// here into what gets stored: title, view, article, actionables, Areas, goals and a reminder.
import { z } from 'zod';

import { findSimilarArea } from './areas.ts';
import type { ChatTurn } from './chat.ts';
import { isImageType, isVideoType, PIPELINE_VIEWS, type ItemType, type PipelineView } from './items.ts';
import { clockSeconds } from './links.ts';
import {
  areaForKey,
  MAX_AUTO_AREAS,
  NEW_AREA_JSON_SCHEMA,
  normalizeNewArea,
  normalizeReminder,
  ProposedArea,
  REMINDER_JSON_SCHEMA,
  SuggestedReminder,
  type AreaRef,
} from './triage.ts';

export const TITLE_MAX = 90;

// ------------------------------------------------------------------ stored shapes

export const ArticleBlock = z.discriminatedUnion('type', [
  z.object({ type: z.literal('p'), text: z.string().min(1) }),
  z.object({ type: z.literal('h'), text: z.string().min(1) }),
  z.object({ type: z.literal('q'), text: z.string().min(1), attribution: z.string().nullable() }),
  z.object({ type: z.literal('place'), number: z.number().int().positive(), name: z.string().min(1), neighborhood: z.string().nullable(), text: z.string() }),
  /** A picture inside the article. `path` is in the derived bucket, under the owner's folder. Written by the server only. */
  z.object({ type: z.literal('img'), path: z.string().min(1), caption: z.string().nullable() }),
  /** A timestamped note: where in a video or recording, a title and what was said. */
  z.object({ type: z.literal('ts'), at: z.string().min(1), title: z.string().min(1), text: z.string() }),
  /** One exercise of a routine: its sets, a cue, and where in the video it is shown. */
  z.object({ type: z.literal('ex'), name: z.string().min(1), sets: z.string().nullable(), cue: z.string().nullable(), at: z.string().nullable() }),
]);
export type ArticleBlock = z.infer<typeof ArticleBlock>;

/** `items.article` (PRD section 5). `hero.path` is in the originals bucket: the picture that was saved. */
export const Article = z.object({
  kicker: z.string().nullable(),
  headline: z.string().min(1),
  dek: z.string().nullable(),
  source_line: z.string().nullable(),
  hero: z.object({ path: z.string(), caption: z.string().nullable(), focus: z.string().nullable() }).nullable(),
  blocks: z.array(ArticleBlock),
  marks: z.array(z.object({ time: z.number(), label: z.string() })),
  /**
   * The sources of a combined guide, in the order they were saved (PRD 10.4). `path` is the
   * source's own picture when it has one, in `bucket`; `item_id` is the save it came from.
   */
  pages: z.array(
    z.object({
      label: z.string().min(1),
      path: z.string().nullable(),
      bucket: z.enum(['originals', 'derived']).nullable().default(null),
      item_id: z.string().nullable().default(null),
    }),
  ),
});
export type Article = z.infer<typeof Article>;

export const ThreadData = z.object({
  assistant_name: z.string().min(1),
  takeaways: z.array(z.string().min(1)),
  turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().min(1) })).min(1),
});
export type ThreadData = z.infer<typeof ThreadData>;

export const EventData = z.object({
  title: z.string().min(1),
  /** Who is putting it on. Events stored before M2 have no such field. */
  organizer: z.string().nullable().optional(),
  starts_at: z.string().nullable(),
  ends_at: z.string().nullable(),
  timezone: z.string().nullable(),
  venue: z.string().nullable(),
  address: z.string().nullable(),
  /** Located on the phone later (PRD 10.3). */
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  url: z.string().nullable(),
  details: z.array(z.object({ label: z.string().min(1), value: z.string().min(1) })),
});
export type EventData = z.infer<typeof EventData>;

export const Actionable = z.object({
  text: z.string().min(1),
  detail: z.string().nullable(),
  url: z.string().nullable(),
  reminder_title: z.string().nullable(),
});
export type Actionable = z.infer<typeof Actionable>;

/** What the transcript view shows above the transcript itself, which is read from the stored text. */
export const TranscriptData = z.object({
  summary: z.array(z.string().min(1)),
  key_points: z.array(z.string().min(1)),
  chapters: z.array(z.object({ t_start: z.number().min(0), title: z.string().min(1), summary: z.string().nullable() })),
});
export type TranscriptData = z.infer<typeof TranscriptData>;

export const Place = z.object({
  name: z.string().min(1),
  neighborhood: z.string().nullable(),
  address: z.string().nullable(),
  note: z.string().nullable(),
  /** When the video names it, in seconds. */
  t_seconds: z.number().min(0).nullable().optional(),
});
export type Place = z.infer<typeof Place>;

export const UnderstandResult = z.object({
  title: z.string().min(1).max(TITLE_MAX),
  dek: z.string().nullable(),
  view: z.enum(PIPELINE_VIEWS),
  article: Article.nullable(),
  view_data: z.union([ThreadData, EventData, TranscriptData]).nullable(),
  actionables: z.array(Actionable),
  places: z.array(Place),
  area_ids: z.array(z.string()).max(MAX_AUTO_AREAS),
  goal_ids: z.array(z.string()),
  new_area: ProposedArea.nullable(),
  reminder: SuggestedReminder.nullable(),
});
export type UnderstandResult = z.infer<typeof UnderstandResult>;

export type UnderstandContext = {
  type: ItemType;
  areas: readonly AreaRef[];
  goals: readonly { id: string }[];
  /** Turns read from a pasted AI chat. Empty for everything else. */
  turns: readonly ChatTurn[];
  /** The saved picture, for an image save: it leads the article. */
  hero?: { path: string; focus: string | null } | null;
  /** True when the source carries times (a transcript with timestamps). Times in the answer are kept only then. */
  timed?: boolean;
};

// ------------------------------------------------------------------ what the model answers in

const nullable = (type: string) => ({ type: [type, 'null'] });
const object = (properties: Record<string, unknown>, type: unknown = 'object') => ({
  type,
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
});

export const UNDERSTAND_JSON_SCHEMA = object({
  title: { type: 'string' },
  dek: nullable('string'),
  kicker: nullable('string'),
  view: { type: 'string', enum: [...PIPELINE_VIEWS] },
  blocks: {
    type: 'array',
    items: object({
      type: { type: 'string', enum: ['p', 'h', 'q', 'place', 'ts', 'ex'] },
      text: { type: 'string' },
      attribution: nullable('string'),
      name: nullable('string'),
      neighborhood: nullable('string'),
      title: nullable('string'),
      at: nullable('string'),
      sets: nullable('string'),
      cue: nullable('string'),
    }),
  },
  actionables: {
    type: 'array',
    items: object({ text: { type: 'string' }, detail: nullable('string'), url: nullable('string'), reminder_title: nullable('string') }),
  },
  places: {
    type: 'array',
    items: object({ name: { type: 'string' }, neighborhood: nullable('string'), address: nullable('string'), note: nullable('string'), at: nullable('string') }),
  },
  areas: { type: 'array', items: { type: 'string' } },
  new_area: NEW_AREA_JSON_SCHEMA,
  goals: { type: 'array', items: { type: 'string' } },
  reminder: REMINDER_JSON_SCHEMA,
  thread: object({ assistant_name: nullable('string'), takeaways: { type: 'array', items: { type: 'string' } } }, ['object', 'null']),
  event: object(
    {
      title: { type: 'string' },
      organizer: nullable('string'),
      starts_at: nullable('string'),
      ends_at: nullable('string'),
      timezone: nullable('string'),
      venue: nullable('string'),
      address: nullable('string'),
      url: nullable('string'),
      details: { type: 'array', items: object({ label: { type: 'string' }, value: { type: 'string' } }) },
    },
    ['object', 'null'],
  ),
  transcript: object(
    {
      summary: { type: 'array', items: { type: 'string' } },
      key_points: { type: 'array', items: { type: 'string' } },
      chapters: { type: 'array', items: object({ at: { type: 'string' }, title: { type: 'string' }, summary: nullable('string') }) },
    },
    ['object', 'null'],
  ),
});

// ------------------------------------------------------------------ normalising

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const orNull = (value: unknown) => str(value) || null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function safeUrl(value: unknown): string | null {
  const text = str(value);
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    return new URL(text).toString() && text;
  } catch {
    return null;
  }
}

/** Cuts at a word and marks the cut, so a long model title never breaks a row. */
export function clampTitle(title: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= TITLE_MAX) return clean;
  const cut = clean.slice(0, TITLE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function blocks(raw: unknown): ArticleBlock[] {
  const out: ArticleBlock[] = [];
  let places = 0;
  for (const entry of list(raw)) {
    if (!isRecord(entry)) continue;
    const text = str(entry.text);
    if (entry.type === 'place') {
      const name = str(entry.name);
      if (name) out.push({ type: 'place', number: ++places, name, neighborhood: orNull(entry.neighborhood), text });
    } else if (entry.type === 'ex') {
      const name = str(entry.name);
      if (name) out.push({ type: 'ex', name, sets: orNull(entry.sets), cue: orNull(entry.cue), at: orNull(entry.at) });
    } else if (!text) {
      continue;
    } else if (entry.type === 'ts') {
      const at = str(entry.at);
      const title = str(entry.title);
      if (at && title) out.push({ type: 'ts', at, title, text });
    } else if (entry.type === 'q') {
      out.push({ type: 'q', text, attribution: orNull(entry.attribution) });
    } else if (entry.type === 'h' || entry.type === 'p') {
      out.push({ type: entry.type, text });
    }
  }
  return out;
}

function actionables(raw: unknown): Actionable[] {
  const out: Actionable[] = [];
  for (const entry of list(raw)) {
    if (!isRecord(entry) || !str(entry.text)) continue;
    out.push({ text: str(entry.text), detail: orNull(entry.detail), url: safeUrl(entry.url), reminder_title: orNull(entry.reminder_title) });
  }
  return out.slice(0, 60);
}

function places(raw: unknown, timed: boolean): Place[] {
  const out: Place[] = [];
  for (const entry of list(raw)) {
    if (!isRecord(entry) || !str(entry.name)) continue;
    out.push({ name: str(entry.name), neighborhood: orNull(entry.neighborhood), address: orNull(entry.address), note: orNull(entry.note), t_seconds: timed ? clockSeconds(str(entry.at)) : null });
  }
  return out.slice(0, 40);
}

function transcript(raw: unknown, context: UnderstandContext): TranscriptData | null {
  if (!context.timed || !isVideoType(context.type) && context.type !== 'recording' || !isRecord(raw)) return null;
  const chapters: TranscriptData['chapters'] = [];
  for (const entry of list(raw.chapters)) {
    if (!isRecord(entry)) continue;
    const at = clockSeconds(str(entry.at));
    if (at !== null && str(entry.title)) chapters.push({ t_start: at, title: str(entry.title), summary: orNull(entry.summary) });
  }
  chapters.sort((a, b) => a.t_start - b.t_start);
  const data = { summary: list(raw.summary).map(str).filter(Boolean).slice(0, 6), key_points: list(raw.key_points).map(str).filter(Boolean).slice(0, 8), chapters: chapters.slice(0, 40) };
  return data.summary.length + data.chapters.length > 0 ? data : null;
}

const MAX_MARKS = 12;

/** The moments worth jumping to, for the chips under a video: the article's own timestamps, else its exercises, places or chapters. */
function marks(written: readonly ArticleBlock[], found: readonly Place[], chapters: TranscriptData | null, context: UnderstandContext): Article['marks'] {
  if (!context.timed || !isVideoType(context.type) && context.type !== 'recording') return [];
  const from = (pairs: { time: number | null | undefined; label: string }[]) => pairs.filter((pair): pair is { time: number; label: string } => typeof pair.time === 'number').slice(0, MAX_MARKS);
  const candidates = [
    from(written.flatMap((entry) => (entry.type === 'ts' ? [{ time: clockSeconds(entry.at), label: entry.title }] : []))),
    from(written.flatMap((entry) => (entry.type === 'ex' && entry.at ? [{ time: clockSeconds(entry.at), label: entry.name }] : []))),
    from(found.map((place) => ({ time: place.t_seconds, label: place.name }))),
    from((chapters?.chapters ?? []).map((chapter) => ({ time: chapter.t_start, label: chapter.title }))),
  ];
  return candidates.find((entry) => entry.length > 0) ?? [];
}

function thread(raw: unknown, context: UnderstandContext): ThreadData | null {
  if (context.type !== 'chat' || context.turns.length === 0 || !isRecord(raw)) return null;
  return {
    assistant_name: str(raw.assistant_name) || 'Assistant',
    takeaways: list(raw.takeaways).map(str).filter(Boolean).slice(0, 8),
    turns: context.turns.map((turn) => ({ role: turn.role, text: turn.text })),
  };
}

function event(raw: unknown): EventData | null {
  if (!isRecord(raw) || !str(raw.title)) return null;
  const details: EventData['details'] = [];
  for (const entry of list(raw.details)) {
    if (isRecord(entry) && str(entry.label) && str(entry.value)) details.push({ label: str(entry.label), value: str(entry.value) });
  }
  return {
    title: str(raw.title),
    organizer: orNull(raw.organizer),
    starts_at: orNull(raw.starts_at),
    ends_at: orNull(raw.ends_at),
    timezone: orNull(raw.timezone),
    venue: orNull(raw.venue),
    address: orNull(raw.address),
    lat: null,
    lng: null,
    url: safeUrl(raw.url),
    details,
  };
}

/** Returns what to store, or null when the answer is not usable at all. */
export function normalizeUnderstand(raw: unknown, context: UnderstandContext): UnderstandResult | null {
  if (!isRecord(raw)) return null;
  const title = clampTitle(str(raw.title));
  if (!title) return null;
  const dek = orNull(raw.dek);

  const items = actionables(raw.actionables);
  const threadData = raw.view === 'thread' ? thread(raw.thread, context) : null;
  const eventData = raw.view === 'event' ? event(raw.event) : null;
  const transcriptData = transcript(raw.transcript, context);
  const found = places(raw.places, context.timed === true);

  // A view with nothing to show falls back to the article, which every save but a plain photo has.
  let view: PipelineView = 'article';
  if (raw.view === 'list' && items.length > 0) view = 'list';
  else if (raw.view === 'thread' && threadData) view = 'thread';
  else if (raw.view === 'event' && eventData) view = 'event';
  else if (raw.view === 'media_only' && isImageType(context.type)) view = 'media_only';
  else if (raw.view === 'transcript' && transcriptData) view = 'transcript';
  else if (raw.view === 'map' && found.length >= 2) view = 'map';

  const areaIds: string[] = [];
  for (const key of list(raw.areas)) {
    const area = areaForKey(key, context.areas);
    if (area && !areaIds.includes(area.id)) areaIds.push(area.id);
  }
  let proposal = normalizeNewArea(raw.new_area);
  if (proposal) {
    const twin = findSimilarArea(proposal.name, context.areas);
    if (twin) {
      if (!areaIds.includes(twin.id)) areaIds.push(twin.id);
      proposal = null;
    } else if (areaIds.length > 0) {
      proposal = null;
    }
  }

  const goalIds: string[] = [];
  for (const key of list(raw.goals)) {
    const match = typeof key === 'string' ? key.trim().match(/^g(\d+)$/i) : null;
    const goal = match ? context.goals[Number(match[1]) - 1] : undefined;
    if (goal && !goalIds.includes(goal.id)) goalIds.push(goal.id);
  }

  const written = view === 'media_only' ? [] : blocks(raw.blocks);
  const article: Article | null =
    view === 'media_only'
      ? null
      : {
          kicker: orNull(raw.kicker),
          headline: title,
          dek,
          source_line: null,
          hero: context.hero ? { path: context.hero.path, caption: null, focus: context.hero.focus } : null,
          blocks: written,
          marks: marks(written, found, transcriptData, context),
          pages: [],
        };

  return {
    title,
    dek,
    view,
    article,
    view_data: view === 'thread' ? threadData : view === 'event' ? eventData : view === 'transcript' ? transcriptData : null,
    actionables: items,
    places: found,
    area_ids: areaIds.slice(0, MAX_AUTO_AREAS),
    goal_ids: goalIds,
    new_area: proposal,
    reminder: normalizeReminder(raw.reminder),
  };
}
