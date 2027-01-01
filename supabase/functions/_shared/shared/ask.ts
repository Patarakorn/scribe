// GENERATED from packages/shared/src/ask.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Ask (PRD 6.2 to 6.5): the request, context chips and the filters they become, the cards an
// answer can carry, the thinking timeline, and the rules for source labels. Everything here is
// pure, so the Edge Function, the app and the tests share one reading of it.
import { z } from 'zod';

import { addDays, dayStart, localDate } from './dates.ts';
import { ITEM_TYPES, typeLabel, type ItemType } from './items.ts';
import { clock, weekdayDate } from './reminder-labels.ts';

const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

// ------------------------------------------------------------------ context chips

/** The groups of the "Of a type" row (PRD section 5). */
export const TYPE_GROUPS = {
  videos: ['reel', 'video'],
  screenshots: ['screenshot', 'photo'],
  documents: ['document', 'article', 'note'],
  chats: ['chat'],
  recordings: ['recording'],
} as const satisfies Record<string, readonly ItemType[]>;
export type TypeGroup = keyof typeof TYPE_GROUPS;
export const TYPE_GROUP_LABELS: Record<TypeGroup, string> = { videos: 'Videos', screenshots: 'Screenshots', documents: 'Documents', chats: 'Chats', recordings: 'Recordings' };

export const PERIODS = ['week', 'month', 'earlier'] as const;
export type Period = (typeof PERIODS)[number];
export const PERIOD_LABELS: Record<Period, string> = { week: 'This week', month: 'This month', earlier: 'Earlier' };

const Label = z.string().min(1).max(120);
export const Chip = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('area'), id: Uuid, label: Label }),
  z.object({ kind: z.literal('type'), group: z.enum(['videos', 'screenshots', 'documents', 'chats', 'recordings']), label: Label }),
  z.object({ kind: z.literal('period'), period: z.enum(PERIODS), label: Label }),
  z.object({ kind: z.literal('item'), id: Uuid, label: Label }),
  /** A photo that goes with one question and is not kept. It filters nothing. */
  z.object({ kind: z.literal('photo'), label: Label }),
]);
export type Chip = z.infer<typeof Chip>;

export const PHOTO_CHIP_LABEL = 'Photo, this question only';

export type SearchFilters = {
  area_ids: string[] | null;
  types: string[] | null;
  /** Saved at or after this instant. */
  saved_after: string | null;
  /** Saved before this instant. */
  saved_before: string | null;
  item_ids: string[] | null;
};

/** "This week" is today and the six days before it; "This month" the thirty days up to today; "Earlier" everything before that. */
export function chipsToFilters(chips: readonly Chip[], now: Date, timeZone: string): SearchFilters {
  const filters: SearchFilters = { area_ids: null, types: null, saved_after: null, saved_before: null, item_ids: null };
  const today = localDate(now, timeZone);
  for (const chip of chips) {
    if (chip.kind === 'area') filters.area_ids = [...(filters.area_ids ?? []), chip.id];
    if (chip.kind === 'type') filters.types = [...TYPE_GROUPS[chip.group]];
    if (chip.kind === 'item') filters.item_ids = [...(filters.item_ids ?? []), chip.id];
    if (chip.kind === 'period') {
      const monthStart = dayStart(addDays(today, -29), timeZone).toISOString();
      if (chip.period === 'week') filters.saved_after = dayStart(addDays(today, -6), timeZone).toISOString();
      if (chip.period === 'month') filters.saved_after = monthStart;
      if (chip.period === 'earlier') filters.saved_before = monthStart;
    }
  }
  return filters;
}

const both = (base: string[] | null, asked: string[] | null | undefined): string[] | null => {
  if (!asked) return base;
  if (!base) return [...asked];
  return asked.filter((value) => base.includes(value));
};

/** What the model asked for, cut down to the chips. It can narrow a search and never widen it. */
export function narrowFilters(base: SearchFilters, asked: Partial<SearchFilters>): SearchFilters {
  const later = (a: string | null, b: string | null | undefined) => (a && b ? (a > b ? a : b) : (a ?? b ?? null));
  const earlier = (a: string | null, b: string | null | undefined) => (a && b ? (a < b ? a : b) : (a ?? b ?? null));
  return {
    area_ids: both(base.area_ids, asked.area_ids),
    types: both(base.types, asked.types),
    saved_after: later(base.saved_after, asked.saved_after),
    saved_before: earlier(base.saved_before, asked.saved_before),
    item_ids: both(base.item_ids, asked.item_ids),
  };
}

export function matchesFilters(save: { id: string; type: string; captured_at: string; area_ids: readonly string[] }, filters: SearchFilters): boolean {
  if (filters.area_ids && !save.area_ids.some((id) => filters.area_ids!.includes(id))) return false;
  if (filters.types && !filters.types.includes(save.type)) return false;
  if (filters.item_ids && !filters.item_ids.includes(save.id)) return false;
  const at = new Date(save.captured_at).toISOString();
  if (filters.saved_after && at < filters.saved_after) return false;
  if (filters.saved_before && !(at < filters.saved_before)) return false;
  return true;
}

// ------------------------------------------------------------------ the request

export const PHOTO_MAX_BASE64 = 4_000_000;

export const ChatSend = z.object({
  action: z.literal('send'),
  conversation_id: Uuid,
  message: z.object({ id: Uuid, text: z.string().trim().min(1).max(4000) }),
  chips: z.array(Chip).max(12).default([]),
  timezone: z.string().min(1).max(64).optional(),
  /** Where the phone is, for this one question. Used and forgotten: it is never written to a table or a log. */
  location: z
    .object({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      accuracy: z.number().min(0).max(1_000_000).nullable().optional(),
      place: z.string().max(120).nullable().optional(),
    })
    .optional(),
  /** The question is about what is near the person, whether or not a location came with it. */
  location_wanted: z.boolean().optional(),
  /** A downscaled picture for this one question. It goes to the model and is not stored. */
  photo: z.object({ mime: z.enum(['image/jpeg', 'image/png']), data: z.string().min(1).max(PHOTO_MAX_BASE64).regex(/^[A-Za-z0-9+/]+=*$/) }).optional(),
});
export type ChatSend = z.infer<typeof ChatSend>;

export const ChatRequest = z.discriminatedUnion('action', [ChatSend, z.object({ action: z.literal('suggest') })]);
export type ChatRequest = z.infer<typeof ChatRequest>;

export type StarterChip = { emoji: string; label: string; question: string };

export const QUESTIONS_PER_DAY = 200;
export const WEB_SEARCHES_PER_DAY = 30;

// ------------------------------------------------------------------ cards

export type AreaTag = { id: string; name: string; emoji: string };
export type LabelCard = { kind: 'label'; text: string };
export type SaveCard = { kind: 'save'; item_id: string; title: string; meta: string; type: string; thumb_path: string | null };
export type PlaceRow = { name: string; neighborhood: string | null; lat: number | null; lng: number | null };
export type PlacesCard = { kind: 'places'; item_id: string; title: string; meta: string; total: number; neighborhoods: number; more: string; rows: PlaceRow[] };
export type ChecklistCard = { kind: 'checklist'; item_id: string; title: string; rows: { id: string; text: string; done: boolean }[] };
export type MediaCard = {
  kind: 'media';
  item_id: string;
  title: string;
  meta: string;
  type: string;
  thumb_path: string | null;
  source_url: string | null;
  at_seconds: number | null;
  duration_seconds: number | null;
};
export type ReminderCard = {
  kind: 'reminder';
  reminder_id: string;
  title: string;
  due_date: string | null;
  due_time: string | null;
  areas: AreaTag[];
  item_id: string | null;
  item_title: string | null;
};
export type WebRow = { title: string; url: string; site: string };
export type WebCard = { kind: 'web'; rows: WebRow[] };
export type NearRow = { place_id: string; item_id: string; name: string; neighborhood: string | null; lat: number; lng: number; distance_m?: number };
export type NearCard = { kind: 'near'; rows: NearRow[] };
/**
 * A save Ask edited from what the person said (M18). `revision_id` is the `item_revisions` row
 * that keeps the words from before, for Undo. `undone` is false as the card is made; whether it
 * was undone since is read from that row (`undone_at`), so it holds across reloads.
 */
export type EditCard = { kind: 'edit'; item_id: string; revision_id: string; title: string; summary: string; undone: boolean };
export type Card = LabelCard | SaveCard | PlacesCard | ChecklistCard | MediaCard | ReminderCard | WebCard | NearCard | EditCard;

/** What the model may ask to show. It names saves by id; the server fills in the rest from the database. */
export const CardSpec = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('save'), item_id: Uuid }),
  z.object({ kind: z.literal('places'), item_id: Uuid }),
  z.object({ kind: z.literal('checklist'), item_id: Uuid }),
  z.object({ kind: z.literal('media'), item_id: Uuid, at_seconds: z.number().min(0).max(86_400).nullable().optional() }),
  /** The places `nearby_places` found. `place_ids` picks some of them; without it the closest are shown. */
  z.object({ kind: z.literal('near'), place_ids: z.array(Uuid).max(10).optional() }),
  z.object({ kind: z.literal('label'), text: z.string().trim().min(1).max(60) }),
]);
export type CardSpec = z.infer<typeof CardSpec>;

export const PLACES_SHOWN = 4;
export const NEAR_SHOWN = 3;

/** "✈️ Travel · Reel": the save's Areas as their chips read, then its type. */
export function saveMeta(areas: readonly { name: string; emoji?: string | null }[], type: string): string {
  const kind = (ITEM_TYPES as readonly string[]).includes(type) ? typeLabel(type as ItemType) : '';
  const names = areas.map((area) => `${area.emoji ?? ''} ${area.name}`.trim());
  return [names.join(', '), kind].filter(Boolean).join(' · ');
}

const hhmm = (time: string | null) => (time ? time.slice(0, 5) : null);

/** "Sat, Dec 26 · 9:00 AM" */
export function reminderLine(dueDate: string, dueTime: string | null): string {
  const time = hhmm(dueTime);
  return time ? `${weekdayDate(dueDate)} · ${clock(time, true)}` : weekdayDate(dueDate);
}

export type ReminderWhen = { due_date: string; due_time: string | null };

/** The times the chip on a reminder card steps through: the one it has, then the morning, the late afternoon and the next morning. */
export function reminderTimeOptions(first: ReminderWhen): ReminderWhen[] {
  const start = { due_date: first.due_date, due_time: hhmm(first.due_time) };
  const options = [start, { due_date: start.due_date, due_time: '09:00' }, { due_date: start.due_date, due_time: '17:00' }, { due_date: addDays(start.due_date, 1), due_time: '09:00' }];
  return options.filter((option, index) => options.findIndex((other) => other.due_date === option.due_date && other.due_time === option.due_time) === index);
}

export function distanceLabel(metres: number): string {
  if (metres < 1000) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  if (metres < 10_000) return `${(metres / 1000).toFixed(1)} km`;
  return `${Math.round(metres / 1000).toLocaleString('en-US')} km`;
}

// ------------------------------------------------------------------ answer text

// The provider's web search writes its own citations into the text ("([tabelog.com](https://…))").
// The pages are listed under "From the web" already, so the text keeps none of them.
const CITATION = /\s*\(\s*\[[^\]\n]*\]\(\s*https?:\/\/[^)\s]*\)\s*\)/g;
const LINK = /\[([^\]\n]+)\]\(\s*https?:\/\/[^)\s]*\)/g;
const BARE_URL = /\s*https?:\/\/[^\s)]+/g;

/** The answer without links: a citation goes, a link keeps its words, a bare address goes. */
export function cleanAnswerText(text: string): string {
  return text.replace(CITATION, '').replace(LINK, '$1').replace(BARE_URL, '').replace(/ {2,}/g, ' ');
}

// What the end of streamed text may still turn into a link, so it waits for the next chunk.
const UNFINISHED = [
  /^\(\s*$/,
  /^\(\s*\[[^\]\n]*$/,
  /^\(\s*\[[^\]\n]*\]$/,
  /^\(\s*\[[^\]\n]*\]\(\s*[^)\s]*$/,
  /^\(\s*\[[^\]\n]*\]\(\s*[^)\s]*\)\s*$/,
  /^\[[^\]\n]*$/,
  /^\[[^\]\n]*\]$/,
  /^\[[^\]\n]*\]\(\s*[^)\s]*$/,
  /^h(?:t(?:t(?:p(?:s?(?::(?:\/\/?)?)?)?)?)?)?$/,
  /^https?:\/\/[^\s)]*$/,
];
const HOLD_AT_MOST = 400;

function holdFrom(text: string): number {
  let cut = text.length;
  for (let at = Math.max(0, text.length - HOLD_AT_MOST); at < text.length; at += 1) {
    const char = text[at];
    const wordStart = at === 0 || /[\s(]/.test(text[at - 1]);
    if (char !== '(' && char !== '[' && !(char === 'h' && wordStart)) continue;
    if (UNFINISHED.some((pattern) => pattern.test(text.slice(at)))) {
      cut = at;
      break;
    }
  }
  // The space before a citation goes with it, so spaces wait too.
  while (cut > 0 && /\s/.test(text[cut - 1])) cut -= 1;
  return cut;
}

/** Cleans text as it streams: what could still become a link waits, everything else goes out at once. */
export function createTextCleaner() {
  let held = '';
  return {
    push(delta: string): string {
      held += delta;
      const cut = holdFrom(held);
      const ready = held.slice(0, cut);
      held = held.slice(cut);
      return cleanAnswerText(ready);
    },
    flush(): string {
      const rest = cleanAnswerText(held);
      held = '';
      return rest;
    },
  };
}

/**
 * A conversation title in sentence case. A capitalised word after the first is kept only when the
 * conversation itself writes it that way inside a sentence (a name such as "Turret" or "Tokyo");
 * acronyms such as "PM" stay as they are.
 */
export function sentenceCaseTitle(title: string, source: string): string {
  const names = new Set<string>();
  for (const match of source.matchAll(/[A-Za-z][A-Za-z'’-]*/g)) {
    const before = source.slice(0, match.index).trimEnd();
    const startsSentence = before.length === 0 || /[.!?\n]$/.test(before);
    if (!startsSentence && /^[A-Z]/.test(match[0])) names.add(match[0]);
  }
  return title
    .split(' ')
    .map((word, index) => {
      if (index === 0 || !/^[A-Z][a-z]/.test(word)) return word;
      const bare = word.replace(/[^A-Za-z'’-]/g, '');
      return names.has(bare) ? word : word.charAt(0).toLowerCase() + word.slice(1);
    })
    .join(' ');
}

export function webSite(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ------------------------------------------------------------------ source labels

export const NOT_FROM_YOUR_SAVES = 'Not from your saves';
export const FROM_THE_WEB = 'From the web';
export const WEB_ROWS_SHOWN = 6;
const reserved = (text: string) => [NOT_FROM_YOUR_SAVES, FROM_THE_WEB].some((label) => label.toLowerCase() === text.trim().toLowerCase());

export type WebSource = { title?: string | null; url: string };

/**
 * Decides where the source labels go while an answer is written. The model does not place them.
 *
 *   - Text is "from the saves" only when this run found saves, showed a card, touched a reminder,
 *     or the conversation already rests on saves. Otherwise "Not from your saves" goes first.
 *   - Whatever follows a web search, or the model's own word that it is going beyond the saves,
 *     comes after "Not from your saves". The saves' cards are shown before that label.
 *   - Web pages are listed last, under "From the web", from the provider's own list.
 *
 * Each method returns the cards to show at that moment, in order.
 */
export function answerFlow(options: { material: boolean }) {
  let grounded = options.material;
  let plain = false;
  let labelled = false;
  let beyondSaves = false;
  let shown = false;
  let held: Card[] = [];
  const web: WebRow[] = [];

  const label = (): Card[] => {
    if (labelled) return [];
    labelled = true;
    return [{ kind: 'label', text: NOT_FROM_YOUR_SAVES }];
  };
  const flush = (): Card[] => {
    const out = held;
    held = [];
    return out;
  };
  const goBeyond = (): Card[] => {
    if (beyondSaves) return [];
    beyondSaves = true;
    return [...flush(), ...label()];
  };

  return {
    /** A tool returned saves, reminders or places of the person's own. */
    found() {
      grounded = true;
    },
    /** The reply gives no information: nothing was found, a question back, or what Scribe can do. */
    plain() {
      plain = true;
    },
    /** Cards the model asked for. They are held and shown after the text they belong to. */
    cards(cards: readonly Card[]) {
      const kept = cards.filter((card) => card.kind !== 'label' || !reserved(card.text));
      if (kept.some((card) => card.kind !== 'label')) {
        grounded = true;
        shown = true;
      }
      held.push(...kept);
    },
    /** Text is about to be written. */
    text(): Card[] {
      return beyondSaves || grounded || plain ? [] : label();
    },
    /** The model says the next part is general knowledge. */
    beyond(): Card[] {
      return goBeyond();
    },
    /** A web search came back. */
    web(sources: readonly WebSource[]): Card[] {
      for (const source of sources) {
        if (web.length >= WEB_ROWS_SHOWN) break;
        const site = webSite(source.url);
        const title = (source.title ?? '').trim();
        const known = web.find((row) => row.url === source.url);
        // The same page can be reported twice, first bare and later with its title.
        if (known && title && known.title === known.site) known.title = title;
        if (!site || !/^https?:\/\//i.test(source.url) || known) continue;
        web.push({ title: title || site, url: source.url, site });
      }
      return goBeyond();
    },
    /** The answer is over. `fallback` is the saves that were read, for an answer that cited none. */
    finish(fallback: readonly Card[] = []): Card[] {
      const out = flush();
      if (!shown && !plain && !labelled && grounded) out.push(...fallback);
      if (web.length > 0) out.push({ kind: 'label', text: FROM_THE_WEB }, { kind: 'web', rows: [...web] });
      return out;
    },
  };
}
export type AnswerFlow = ReturnType<typeof answerFlow>;

// ------------------------------------------------------------------ the thinking timeline

export const STEP_ICONS = ['search', 'video', 'photo', 'file', 'chat', 'mic', 'pin', 'check', 'clock', 'link', 'globe', 'loc'] as const;
export type StepIcon = (typeof STEP_ICONS)[number];
export type Step = { icon: StepIcon; label: string; detail: string | null };

const NOUNS: Record<string, [string, string]> = {
  reel: ['reel', 'reels'],
  video: ['video', 'videos'],
  screenshot: ['screenshot', 'screenshots'],
  photo: ['photo', 'photos'],
  document: ['document', 'documents'],
  chat: ['chat', 'chats'],
  recording: ['recording', 'recordings'],
  note: ['note', 'notes'],
  article: ['article', 'articles'],
};
const A_KIND: Record<string, string> = { reel: 'a reel', video: 'a video', screenshot: 'a screenshot', photo: 'a photo', document: 'a document', chat: 'an AI chat', recording: 'a recording', note: 'a note', article: 'an article' };
const KIND_ICON: Record<string, StepIcon> = { reel: 'video', video: 'video', screenshot: 'photo', photo: 'photo', document: 'file', article: 'file', note: 'file', chat: 'chat', recording: 'mic' };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const noun = (types: readonly string[]): [string, string] => (types.length > 0 && types.every((type) => type === types[0]) && NOUNS[types[0]]) || ['save', 'saves'];
const listed = (words: readonly string[]) => (words.length <= 1 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

type Loose = Record<string, unknown>;
const rows = (value: unknown): Loose[] => (Array.isArray(value) ? (value as Loose[]) : []);

/** The steps a tool call adds to the timeline, from what it was asked and what it returned. */
export function stepsFor(tool: string, input: unknown, output: unknown): Step[] {
  const asked = (input ?? {}) as Loose;
  const got = (output ?? {}) as Loose;

  if (tool === 'search_saves' || (tool === 'plain_reply' && asked.kind === 'help' && got.library)) {
    const hits = rows(got.hits);
    const library = (got.library ?? { saves: 0, areas: 0 }) as { saves: number; areas: number };
    if (hits.length === 0) {
      if (library.saves === 0) return [{ icon: 'search', label: 'Checking your saves', detail: 'Nothing saved yet' }];
      return [{ icon: 'search', label: 'Searching your saves', detail: `${count(library.saves, 'save', 'saves')} in ${count(library.areas, 'Area', 'Areas')}` }];
    }
    const [one, many] = noun(hits.map((hit) => String(hit.type)));
    const shared = ((hits[0].areas as string[] | undefined) ?? []).find((area) => hits.every((hit) => ((hit.areas as string[] | undefined) ?? []).includes(area)));
    return [{ icon: 'search', label: 'Searching your saves', detail: `${count(hits.length, one, many)}${shared ? ` in ${shared}` : ''}` }];
  }

  if (tool === 'get_item') {
    const items = rows(got.items);
    if (items.length === 0) return [];
    const types = items.map((item) => String(item.type));
    const same = types.every((type) => type === types[0]);
    if (!same) return [{ icon: 'file', label: `Reading ${items.length} sources`, detail: capital(listed([...new Set(types)].map((type) => A_KIND[type] ?? 'a save'))) }];
    const [one, many] = noun(types);
    const minutes = typeof items[0].duration_seconds === 'number' ? Math.round((items[0].duration_seconds as number) / 60) : null;
    const detail =
      types[0] === 'reel'
        ? 'Captions, on-screen text and audio'
        : types[0] === 'video'
          ? items.length === 1 && minutes
            ? `${count(minutes, 'minute', 'minutes')}, with transcript`
            : 'Captions and transcript'
          : types[0] === 'recording'
            ? 'The transcript'
            : items.length === 1
              ? String(items[0].title ?? '') || null
              : null;
    return [{ icon: KIND_ICON[types[0]] ?? 'file', label: `Reading ${count(items.length, one, many)}`, detail }];
  }

  if (tool === 'show_cards') {
    const steps: Step[] = [];
    for (const card of rows(got.cards) as unknown as Card[]) {
      if (card.kind === 'places') {
        const places = count(card.total, 'place', 'places');
        steps.push({ icon: 'pin', label: 'Pulling places', detail: card.neighborhoods > 0 ? `${places} in ${count(card.neighborhoods, 'neighborhood', 'neighborhoods')}` : places });
      }
      if (card.kind === 'checklist') steps.push({ icon: 'check', label: 'Pulling items', detail: count(card.rows.length, 'item', 'items') });
    }
    return steps;
  }

  if (tool === 'create_reminder' || tool === 'update_reminder') {
    const reminder = got.reminder as { due_date?: string | null; due_time?: string | null } | undefined;
    if (!reminder) return [];
    const time = hhmm(reminder.due_time ?? null);
    const when = reminder.due_date ? `${weekdayDate(reminder.due_date)}${time ? `, ${clock(time, true)}` : ''}` : null;
    const phrase = typeof asked.when_phrase === 'string' && asked.when_phrase.trim() ? asked.when_phrase.trim() : null;
    const steps: Step[] = [{ icon: 'clock', label: tool === 'create_reminder' ? 'Reading the time' : 'Changing the reminder', detail: when && phrase ? `${capital(phrase)} is ${when}` : when }];
    if (tool === 'create_reminder' && typeof got.item_title === 'string' && got.item_title) {
      steps.push({ icon: 'link', label: got.item_view && got.item_view !== 'list' ? 'Attaching the save' : 'Attaching the list', detail: got.item_title });
    }
    return steps;
  }

  if (tool === 'web_search') return [{ icon: 'globe', label: 'Searching the web', detail: count(rows(got.sources).length, 'result', 'results') }];

  if (tool === 'nearby_places') {
    const total = typeof got.total === 'number' ? got.total : rows(got.rows).length;
    const where = typeof got.city === 'string' && got.city ? `in ${got.city}` : 'nearby';
    const nothingNear = rows(got.rows).length === 0 && Array.isArray(got.nearest);
    return [
      { icon: 'loc', label: CHECKING_WHERE, detail: typeof got.place === 'string' && got.place ? got.place : null },
      { icon: 'pin', label: MEASURING, detail: nothingNear ? `Nothing within ${got.within_km} km` : `${count(total, 'saved place', 'saved places')} ${where}` },
    ];
  }

  if (tool === 'list_reminders') return [{ icon: 'clock', label: 'Checking your reminders', detail: count(rows(got.reminders).length, 'reminder', 'reminders') }];

  // M18: reading a save's write-up to edit it, and the edit.
  if (tool === 'get_writeup') return got.error || typeof got.title !== 'string' ? [] : [{ icon: 'file', label: 'Reading the write-up', detail: got.title || null }];
  if (tool === 'edit_save') {
    const edited = got.edited as { summary?: unknown } | undefined;
    return edited ? [{ icon: 'file', label: 'Editing the save', detail: typeof edited.summary === 'string' && edited.summary ? edited.summary : null }] : [];
  }

  return [];
}

const CHECKING_WHERE = 'Checking where you are';
const MEASURING = 'Measuring distance';

export function thoughtLabel(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  return `Thought for ${whole} ${whole === 1 ? 'second' : 'seconds'}`;
}

// ------------------------------------------------------------------ a stored message

/** The parts of a message, as the stream carries them and as the `messages` table keeps them. */
export type AskPart =
  | { type: 'text'; text: string }
  | { type: 'data-step'; id: string; data: Step }
  | { type: 'data-card'; id: string; data: Card }
  | { type: 'data-thought'; data: { seconds: number } }
  | { type: 'data-stopped'; data: Record<string, never> }
  | { type: 'data-photo'; data: Record<string, never> };

/**
 * What is kept of an answer. Where the person was is not: the place name and the count of places
 * around it leave the timeline, and distances leave the near card.
 */
export function storableParts(parts: readonly AskPart[]): AskPart[] {
  return parts.map((part) => {
    if (part.type === 'data-step' && (part.data.label === CHECKING_WHERE || part.data.label === MEASURING)) return { ...part, data: { ...part.data, detail: null } };
    if (part.type === 'data-card' && part.data.kind === 'near') {
      return { ...part, data: { kind: 'near', rows: part.data.rows.map((row) => ({ place_id: row.place_id, item_id: row.item_id, name: row.name, neighborhood: row.neighborhood, lat: row.lat, lng: row.lng })) } };
    }
    return part;
  });
}

/** One line per card, so a later question such as "remind me to buy these" knows what was on screen. */
export function cardNote(card: Card): string | null {
  switch (card.kind) {
    case 'save':
      return `save ${card.item_id} "${card.title}"`;
    case 'places':
      return `places from save ${card.item_id} "${card.title}"`;
    case 'checklist':
      return `checklist "${card.title}" from save ${card.item_id}`;
    case 'media':
      return `video from save ${card.item_id} "${card.title}"`;
    case 'reminder':
      return `reminder ${card.reminder_id} "${card.title}"${card.due_date ? ` due ${card.due_date}${card.due_time ? ` ${card.due_time.slice(0, 5)}` : ''}` : ''}`;
    case 'near':
      return `nearby places: ${card.rows.map((row) => row.name).join(', ')}`;
    case 'web':
      return `web pages: ${card.rows.map((row) => row.site).join(', ')}`;
    case 'edit':
      return `edited save ${card.item_id} "${card.title}": ${card.summary}`;
    case 'label':
      return null;
  }
}

/** A stored message as the model reads it back: its words, then what was shown with them. */
export function partsAsText(parts: readonly AskPart[]): string {
  const text = parts.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text.trim()).filter(Boolean).join('\n\n');
  const shown = parts.flatMap((part) => (part.type === 'data-card' ? [cardNote(part.data)] : [])).filter(Boolean);
  const photo = parts.some((part) => part.type === 'data-photo') ? '\n[The person attached a photo to this question. It was not kept.]' : '';
  return `${text}${shown.length > 0 ? `\n[Shown with this answer: ${shown.join('; ')}]` : ''}${photo}`.trim();
}

export type ShownCard = { kind: Card['kind']; item_id: string | null; title: string | null };
export function shownCards(parts: readonly AskPart[]): ShownCard[] {
  return parts.flatMap((part) => {
    if (part.type !== 'data-card' || part.data.kind === 'label' || part.data.kind === 'web' || part.data.kind === 'near') return [];
    return [{ kind: part.data.kind, item_id: part.data.item_id, title: part.data.title }];
  });
}

// ------------------------------------------------------------------ replies Scribe writes itself

export const HELP_TEXT_EMPTY =
  'Once you have saved a few things, ask for them the way you would ask a friend: “where was that ramen place”, “what did the lecture say about corridors”, “remind me Saturday to buy these”. I answer from your saves first, and say so when I go beyond them.';
export const HELP_TEXT =
  'Ask for what you saved the way you would ask a friend: “where was that ramen place”, “what did the lecture say about corridors”, “remind me Saturday to buy these”. I answer from your saves first, and say so when I go beyond them.';

/** "I couldn’t find that in your saves yet." and, when there are Areas, where to look instead. */
export function nothingFoundText(areaNames: readonly string[], scoped: boolean): string {
  const first = 'I couldn’t find that in your saves yet.';
  if (scoped) return `${first} Nothing in this context matches. Remove a chip to search everything you saved.`;
  if (areaNames.length === 0) return `${first} Save something with + and ask again.`;
  return `${first} Try asking about something in ${listed(areaNames.slice(0, 3)).replace(/ and ([^,]+)$/, ' or $1')}.`;
}

// ------------------------------------------------------------------ the drawer

export type ConversationRow = { id: string; title: string | null; summary: string | null; updated_at: string };
export type ConversationGroup<T extends ConversationRow = ConversationRow> = { title: 'Today' | 'This week' | 'Earlier'; rows: T[] };

/** Today, then the six days before it, then everything older. Newest first, empty groups left out. */
export function conversationGroups<T extends ConversationRow>(list: readonly T[], now: Date, timeZone: string): ConversationGroup<T>[] {
  const today = localDate(now, timeZone);
  const weekStart = addDays(today, -6);
  const groups: ConversationGroup<T>[] = [
    { title: 'Today', rows: [] },
    { title: 'This week', rows: [] },
    { title: 'Earlier', rows: [] },
  ];
  for (const row of [...list].sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1))) {
    const day = localDate(new Date(row.updated_at), timeZone);
    groups[day >= today ? 0 : day >= weekStart ? 1 : 2].rows.push(row);
  }
  return groups.filter((group) => group.rows.length > 0);
}
