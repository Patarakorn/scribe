// The tools the chat model can use (PRD 6.3). Every one of them reads and writes with the
// caller's own token, so row-level security decides what it can touch, and every one checks the
// ids a model hands it against the caller's rows and the context chips before using them.
//
// A tool returns two things: what the model reads next, and an outcome for the thread (timeline
// steps, cards, whether the answer now rests on the person's saves). The handler picks the
// outcome up when the tool's result comes through the stream, so the thread stays in order.
import { tool, type ToolSet } from 'ai';
import { z } from 'zod';

import { type Area, number, openRemindersPath, readSaves, type Save, text, UUID } from '../_shared/library.ts';
import type { Rest, Row } from '../_shared/rest.ts';
import {
  type AreaTag,
  type Card,
  CardSpec,
  distanceLabel,
  HELP_TEXT,
  HELP_TEXT_EMPTY,
  matchesFilters,
  narrowFilters,
  NEAR_SHOWN,
  type NearRow,
  nothingFoundText,
  PLACES_SHOWN,
  type ReminderCard,
  saveMeta,
  type SearchFilters,
  type Step,
  stepsFor,
  TYPE_GROUPS,
  WEB_SEARCHES_PER_DAY,
  type WebSource,
} from '../_shared/shared/ask.ts';
import { dayStart, shortDate } from '../_shared/shared/dates.ts';
import { type FakeToolResult, fakeWebSources } from '../_shared/shared/fake-ai.ts';
import { type ItemType, typeLabel } from '../_shared/shared/items.ts';
import { BYDAY, repeatFrom as sharedRepeatFrom } from '../_shared/shared/reminder-draft.ts';
import { applyWriteupEdit, EditedBlock, WRITEUP_COLUMNS, writeupBlocks, writeupDigest, writeupOf } from '../_shared/shared/writeup-edit.ts';

// The reading itself is shared with the `mcp` function: ../_shared/library.ts.
export type { Area, Save };

const Uuid = z.string().regex(UUID);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const RepeatInput = z
  .object({
    every: z.enum(['day', 'week', 'month']),
    weekdays: z.array(z.enum(BYDAY)).max(7).nullable().optional().describe('For a weekly repeat on particular days: ["MO", "TH"]. Leave out to repeat on the day of due_date.'),
  })
  .describe('How it repeats. Only when the person asked for something every day, week or month.');

/** Shared with the spoken Reminder tile and suggestions (M18): `reminder-draft.ts`. */
const repeatFrom = (repeat: z.infer<typeof RepeatInput>, day: string) => sharedRepeatFrom({ every: repeat.every, weekdays: repeat.weekdays ?? null }, day);

const SEARCH_HITS = 8;
const READ_AT_ONCE = 6;
const NEARBY_RADIUS_M = 50_000;
const NEARBY_ROWS = 10;
/** With nothing saved within reach, this many of the closest places are named instead. */
const NEAREST_BEYOND = 3;

/** Great-circle distance in metres, as `nearby_places` measures it. */
function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (value: number) => (value * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** What a tool call means for the thread. */
export type Outcome = {
  steps?: Step[];
  /** Cards to show with the answer. */
  cards?: Card[];
  /** The answer now rests on something of the person's own. */
  found?: boolean;
  /** The reply gives no information, so it needs no source label. */
  plain?: boolean;
  /** The reply itself, when Scribe writes it. The run ends after it. */
  text?: string;
  /** What follows is general knowledge. */
  beyond?: boolean;
  web?: WebSource[];
};

export type ToolContext = {
  user: Rest;
  server: Rest;
  userId: string;
  uuid: () => string;
  timeZone: string;
  /** The day the daily counters belong to. */
  usageDay: string;
  areas: Area[];
  /** What the context chips allow. Every search and every id is cut down to this. */
  filters: SearchFilters;
  scoped: boolean;
  location: { lat: number; lng: number; place: string | null } | null;
  /** The question as a vector, or null when it has no words to search by. */
  embed: (text: string) => Promise<number[] | null>;
  /** 'stand-in' offers the local web search. The provider's own search is added by the handler. */
  web: 'none' | 'stand-in' | 'provider';
  /** M18: the saves earlier answers in this conversation showed (lowercase ids). Ask may edit these. */
  shown: ReadonlySet<string>;
  /** M18: has a save chunked again after an edit. False when it could not be queued; null when there is no queue. */
  reindex: ((itemId: string) => Promise<boolean>) | null;
  /** The queue settings that are missing, by name, when `reindex` is null. */
  queueMissing: string[];
};

export type ToolRun = {
  outcomes: Map<string, Outcome>;
  /** Every finished call, in order: the stand-in model decides its next step from these. */
  results: FakeToolResult[];
  /** The saves the model has read, for an answer that shows none. */
  read: Map<string, Save>;
  nearby: NearRow[];
  saves: Map<string, Save>;
  library: { saves: number; areas: number } | null;
};

export const newRun = (): ToolRun => ({ outcomes: new Map(), results: [], read: new Map(), nearby: [], saves: new Map(), library: null });

export function chatTools(context: ToolContext, run: ToolRun): ToolSet {
  const { user } = context;
  const areaById = new Map(context.areas.map((area) => [area.id, area]));

  /** The caller's saves by id, as far as they can see them and the chips allow. Ids that fail either test are simply absent. */
  async function saves(ids: readonly string[], withBody = false): Promise<Save[]> {
    const wanted = [...new Set(ids.filter((id) => UUID.test(id)))].map((id) => id.toLowerCase());
    const missing = wanted.filter((id) => !run.saves.has(id) || (withBody && !run.saves.get(id)!.body));
    if (missing.length > 0) {
      for (const save of await readSaves(user, missing, areaById, withBody)) run.saves.set(save.id, save);
    }
    return wanted.map((id) => run.saves.get(id)).filter((save): save is Save => save !== undefined && matchesFilters(save, context.filters));
  }

  async function library(): Promise<{ saves: number; areas: number }> {
    run.library ??= { saves: (await user.count('items?status=eq.ready&deleted_at=is.null&select=id')) ?? 0, areas: context.areas.length };
    return run.library;
  }

  const saveCard = (save: Save): Card => ({ kind: 'save', item_id: save.id, title: save.title, meta: saveMeta(save.area_tags, save.type), type: save.type, thumb_path: save.thumb_path });

  function card(spec: CardSpec, found: Map<string, Save>): Card | null {
    if (spec.kind === 'label') return { kind: 'label', text: spec.text };
    if (spec.kind === 'near') {
      const picked = spec.place_ids ? run.nearby.filter((row) => spec.place_ids!.includes(row.place_id)) : run.nearby;
      const rows = (picked.length > 0 ? picked : run.nearby).slice(0, NEAR_SHOWN);
      return rows.length > 0 ? { kind: 'near', rows } : null;
    }
    const save = found.get(spec.item_id.toLowerCase());
    if (!save) return null;
    if (spec.kind === 'places' && save.places.length > 0) {
      // A place the video never named well enough to find is in the save's list, not on its map.
      const mapped = save.places.filter((place) => !place.lost);
      const shown = mapped.length > 0 ? mapped : save.places;
      const total = shown.length;
      return {
        kind: 'places',
        item_id: save.id,
        title: save.title,
        meta: `${total} ${total === 1 ? 'place' : 'places'}`,
        total,
        neighborhoods: new Set(shown.map((place) => place.neighborhood).filter(Boolean)).size,
        more: total > PLACES_SHOWN && mapped.length > 0 ? `All ${total} on the map` : '',
        rows: shown.slice(0, PLACES_SHOWN).map((place) => ({ name: place.name, neighborhood: place.neighborhood, lat: place.lat, lng: place.lng })),
      };
    }
    if (spec.kind === 'checklist' && save.list.length > 0) return { kind: 'checklist', item_id: save.id, title: save.title, rows: save.list.slice(0, 40) };
    if (spec.kind === 'media' && (save.type === 'video' || save.type === 'reel' || save.type === 'recording')) {
      return {
        kind: 'media',
        item_id: save.id,
        title: save.title,
        meta: [typeLabel(save.type as ItemType), `saved ${shortDate(new Date(save.captured_at), context.timeZone)}`].join(' · '),
        type: save.type,
        thumb_path: save.thumb_path,
        source_url: save.source_url,
        at_seconds: spec.at_seconds ?? null,
        duration_seconds: save.duration_seconds,
      };
    }
    // A card the save cannot fill becomes the plain row that opens it.
    return saveCard(save);
  }

  async function reminderCard(row: Row): Promise<ReminderCard> {
    const id = String(row.id);
    const [links, attached] = await Promise.all([
      user.select(`reminder_areas?reminder_id=eq.${id}&select=area_id`),
      text(row.source_item_id) ? user.select(`items?id=eq.${row.source_item_id}&deleted_at=is.null&select=id,title`) : null,
    ]);
    const areas: AreaTag[] = links.rows.flatMap((link) => (areaById.has(String(link.area_id)) ? [areaById.get(String(link.area_id))!] : []));
    return {
      kind: 'reminder',
      reminder_id: id,
      title: String(row.title),
      due_date: text(row.due_date),
      due_time: text(row.due_time)?.slice(0, 5) ?? null,
      areas,
      item_id: attached?.rows[0] ? String(attached.rows[0].id) : null,
      item_title: attached?.rows[0] ? text(attached.rows[0].title) : null,
    };
  }

  const define = definer(run);

  const tools: ToolSet = {
    search_saves: define(
      'search_saves',
      'Search what the person saved, by words and by meaning. Returns the best matching saves with a snippet. Search before answering anything that could be in their saves.',
      z.object({
        query: z.string().min(1).max(400).describe('What to look for, in a few words.'),
        area_ids: z.array(Uuid).max(10).nullable().optional().describe('Only these Areas.'),
        types: z.array(z.enum(Object.values(TYPE_GROUPS).flat() as [string, ...string[]])).max(9).nullable().optional().describe('Only these kinds of save.'),
        saved_after: Day.nullable().optional().describe('Only saves from this day on, as YYYY-MM-DD.'),
        saved_before: Day.nullable().optional().describe('Only saves from before this day, as YYYY-MM-DD.'),
      }),
      async (input) => {
        const filters = narrowFilters(context.filters, {
          area_ids: input.area_ids ?? null,
          types: input.types ?? null,
          saved_after: input.saved_after ? dayStart(input.saved_after, context.timeZone).toISOString() : null,
          saved_before: input.saved_before ? dayStart(input.saved_before, context.timeZone).toISOString() : null,
        });
        const found = await user.rpc('hybrid_search', { query_text: input.query, query_embedding: await context.embed(input.query), match_count: SEARCH_HITS, ...filters });
        const byId = new Map((await saves(found.rows.map((row) => String(row.item_id)))).map((save) => [save.id, save]));
        const hits = found.rows.flatMap((row) => {
          const save = byId.get(String(row.item_id));
          if (!save) return [];
          return [
            {
              item_id: save.id,
              type: save.type,
              title: save.title,
              dek: save.dek,
              snippet: text(row.snippet)?.slice(0, 500) ?? null,
              areas: save.areas,
              saved: shortDate(new Date(save.captured_at), context.timeZone),
              view: save.view,
              places: save.places.length,
              actionables: save.list.length,
              at_seconds: number(row.t_start_seconds),
            },
          ];
        });
        const output = { hits, library: hits.length === 0 ? await library() : undefined };
        // With chips set, "35 saves in 6 Areas" would describe a search that never happened.
        const steps: Step[] = hits.length === 0 && context.scoped ? [{ icon: 'search', label: 'Searching your saves', detail: 'Inside this context' }] : stepsFor('search_saves', input, output);
        return { output, outcome: { steps } };
      },
    ),

    get_item: define(
      'get_item',
      'Read saves in full: the article, its places, its list, and the timestamps of a video. Use it on the saves an answer will rest on.',
      z.object({ ids: z.array(Uuid).min(1).max(READ_AT_ONCE).describe('The item_id of each save to read.') }),
      async (input) => {
        const found = await saves(input.ids, true);
        for (const save of found) run.read.set(save.id, save);
        const output = {
          items: found.map((save) => ({
            id: save.id,
            type: save.type,
            title: save.title,
            dek: save.dek,
            areas: save.areas,
            saved: shortDate(new Date(save.captured_at), context.timeZone),
            link: save.source_url,
            duration_seconds: save.duration_seconds,
            their_note: save.body?.note ?? null,
            text: save.body?.text ?? '',
            marks: save.body?.marks ?? [],
            places: save.places.map((place) => ({ name: place.name, neighborhood: place.neighborhood, note: place.note })),
            list: save.list.map((row) => ({ text: row.text, done: row.done })),
          })),
        };
        return { output, outcome: { steps: stepsFor('get_item', input, output), found: found.length > 0 } };
      },
    ),

    show_cards: define(
      'show_cards',
      'Choose the cards shown under the answer, in order. Call it before writing an answer that rests on saves.',
      z.object({ cards: z.array(CardSpec).min(1).max(8) }),
      async (input) => {
        const ids = input.cards.flatMap((spec) => ('item_id' in spec ? [spec.item_id] : []));
        const found = new Map((await saves(ids)).map((save) => [save.id, save]));
        const cards: Card[] = [];
        for (const spec of input.cards) {
          const next = card(spec, found);
          if (next && !cards.some((shown) => JSON.stringify(shown) === JSON.stringify(next))) cards.push(next);
        }
        const shown = cards.filter((entry) => entry.kind !== 'label').length;
        return { output: { shown, left_out: input.cards.filter((spec) => spec.kind !== 'label').length - shown }, outcome: { cards, steps: stepsFor('show_cards', input, { cards }) } };
      },
    ),

    list_reminders: define('list_reminders', 'The reminders the person has open, soonest first.', z.object({}), async (input) => {
      const found = await user.select(openRemindersPath());
      const output = { reminders: found.rows.map((row) => ({ id: row.id, title: row.title, due_date: row.due_date, due_time: text(row.due_time)?.slice(0, 5) ?? null, repeat_rule: text(row.repeat_rule) ?? null })) };
      return { output, outcome: { steps: stepsFor('list_reminders', input, output), found: found.rows.length > 0 } };
    }),

    create_reminder: define(
      'create_reminder',
      'Set a reminder for the person. Work the date and time out from today. For "every Monday" and the like, give the first day it is due and how it repeats.',
      z.object({
        title: z.string().trim().min(1).max(120).describe('What to do, as a short instruction: "Buy hot pot groceries".'),
        due_date: Day.nullable().describe('YYYY-MM-DD, or null when no day was given. A repeating reminder needs the first day it is due.'),
        due_time: Time.nullable().describe('HH:MM in 24 hours, or null when no time was given.'),
        when_phrase: z.string().max(80).nullable().optional().describe('The person’s own words for the time: "Saturday morning".'),
        item_id: Uuid.nullable().optional().describe('The save this is about, when there is one.'),
        repeat: RepeatInput.nullable().optional(),
      }),
      async (input) => {
        if (input.repeat && !input.due_date) return { output: { error: 'A repeating reminder needs the first day it is due. Work it out from today and call again.' }, outcome: {} };
        const [about] = input.item_id ? await saves([input.item_id]) : [];
        const id = context.uuid();
        const repeat = input.repeat && input.due_date ? repeatFrom(input.repeat, input.due_date) : null;
        const due_date = repeat?.day ?? input.due_date;
        const row = { id, user_id: context.userId, title: input.title, due_date, due_time: due_date ? input.due_time : null, repeat_rule: repeat?.rule ?? null, status: 'open', created_via: 'chat', source_item_id: about?.id ?? null };
        const saved = await user.insert('reminders', row);
        if (!saved.ok) return { output: { error: 'The reminder could not be saved. Say so, and suggest trying again.' }, outcome: {} };
        // A reminder about a save belongs to that save's Areas.
        if (about && about.area_ids.length > 0) await user.insert('reminder_areas', about.area_ids.map((areaId) => ({ reminder_id: id, area_id: areaId, user_id: context.userId })));
        const shown: ReminderCard = {
          kind: 'reminder',
          reminder_id: id,
          title: row.title,
          due_date: row.due_date,
          due_time: row.due_time,
          areas: (about?.area_ids ?? []).map((areaId) => areaById.get(areaId)!),
          item_id: about?.id ?? null,
          item_title: about?.title ?? null,
        };
        const output = { reminder: { id, title: row.title, due_date: row.due_date, due_time: row.due_time, repeat_rule: row.repeat_rule }, item_title: about?.title ?? null, item_view: about?.view ?? null };
        return { output, outcome: { steps: stepsFor('create_reminder', input, output), cards: [shown], found: true } };
      },
    ),

    update_reminder: define(
      'update_reminder',
      'Change a reminder: its title, day, time or how it repeats. Use the id from create_reminder or list_reminders.',
      z.object({
        reminder_id: Uuid,
        title: z.string().trim().min(1).max(120).nullable().optional().describe('The new title. Leave out to keep it.'),
        due_date: Day.nullable().optional().describe('The new day, YYYY-MM-DD; null takes the day off. Leave out to keep it.'),
        due_time: Time.nullable().optional().describe('The new time, HH:MM in 24 hours; null takes the time off. Leave out to keep it.'),
        when_phrase: z.string().max(80).nullable().optional().describe('The person’s own words for the new time: "Friday evening".'),
        repeat: RepeatInput.nullable().optional().describe('How it repeats from now on; null to make it happen once. Leave out to keep it as it is.'),
      }),
      async (input) => {
        const patch: Row = {};
        if (input.title) patch.title = input.title;
        if (input.due_date !== undefined) patch.due_date = input.due_date;
        if (input.due_time !== undefined) patch.due_time = input.due_time;
        if (input.repeat === null) patch.repeat_rule = null;
        else if (input.repeat) {
          // The repeat starts from the day given here, or from the day the reminder already has.
          let day = input.due_date ?? null;
          if (!day) {
            const now = await user.select(`reminders?id=eq.${input.reminder_id}&deleted_at=is.null&select=due_date`);
            day = text(now.rows[0]?.due_date) ?? null;
          }
          if (!day) return { output: { error: 'A repeating reminder needs the first day it is due. Give due_date as well.' }, outcome: {} };
          const repeat = repeatFrom(input.repeat, day);
          patch.repeat_rule = repeat.rule;
          patch.due_date = repeat.day;
        }
        if (Object.keys(patch).length === 0) return { output: { error: 'Nothing to change.' }, outcome: {} };
        const changed = await user.update(`reminders?id=eq.${input.reminder_id}&deleted_at=is.null`, patch, true);
        if (!changed.ok || changed.rows.length === 0) return { output: { error: 'There is no such reminder.' }, outcome: {} };
        const shown = await reminderCard(changed.rows[0]);
        const output = { reminder: { id: shown.reminder_id, title: shown.title, due_date: shown.due_date, due_time: shown.due_time } };
        return { output, outcome: { steps: stepsFor('update_reminder', input, output), cards: [shown], found: true } };
      },
    ),

    beyond_saves: define(
      'beyond_saves',
      'Call this before writing anything that is not from the person’s saves: general knowledge, or what you see in a photo they attached. What you write after it is shown under "Not from your saves".',
      z.object({ source: z.enum(['general', 'photo']).optional() }),
      () => Promise.resolve({ output: { ok: true }, outcome: { beyond: true } }),
    ),

    plain_reply: define(
      'plain_reply',
      'Call this before a reply that gives no information: "nothing_found" when the saves do not answer and you have nothing true to add, "help" when they ask what Scribe can do, "chat" for a short reply or a question back. For "nothing_found" and "help" Scribe writes the reply, so write nothing after it.',
      z.object({ kind: z.enum(['nothing_found', 'help', 'chat']) }),
      async (input) => {
        if (input.kind === 'chat') return { output: { ok: true }, outcome: { plain: true } };
        if (input.kind === 'nothing_found') return { output: { ok: true, written: true }, outcome: { plain: true, text: nothingFoundText(context.areas.map((area) => area.name), context.scoped) } };
        const counts = await library();
        return { output: { ok: true, written: true }, outcome: { plain: true, text: counts.saves === 0 ? HELP_TEXT_EMPTY : HELP_TEXT, steps: stepsFor('plain_reply', input, { library: counts }) } };
      },
    ),
  };

  // M18: reading a save's write-up and editing it (below).
  Object.assign(tools, editTools(context, run, define, saves));

  const location = context.location;

  async function nearestBeyond() {
    if (!location) return [];
    const placed = await user.select('places?lat=not.is.null&lng=not.is.null&removed_at=is.null&select=id,item_id,merge_id,name,neighborhood,address,lat,lng&limit=500');
    const measured = placed.rows
      .flatMap((row) => {
        const lat = number(row.lat);
        const lng = number(row.lng);
        return lat === null || lng === null ? [] : [{ row, distance_m: metresBetween(location, { lat, lng }) }];
      })
      .sort((a, b) => a.distance_m - b.distance_m);
    const allowed = new Map((await saves(measured.map((entry) => String(entry.row.item_id)))).map((save) => [save.id, save]));
    // A real place saved more than once is named once (M11).
    const named = new Set<string>();
    const once = (row: Record<string, unknown>) => {
      const real = String(row.merge_id ?? row.id);
      return named.has(real) ? false : Boolean(named.add(real));
    };
    return measured
      .filter((entry) => allowed.has(String(entry.row.item_id)) && once(entry.row))
      .slice(0, NEAREST_BEYOND)
      .map(({ row, distance_m }) => ({
        item_id: row.item_id,
        name: row.name,
        neighborhood: row.neighborhood,
        address: row.address,
        distance: distanceLabel(distance_m),
        from_save: allowed.get(String(row.item_id))!.title,
      }));
  }

  if (location) {
    tools.nearby_places = define(
      'nearby_places',
      'The places in the person’s saves, by distance from where they are now, closest first.',
      z.object({ query: z.string().max(200).nullable().optional().describe('What they are looking for, such as "sushi".') }),
      async (input) => {
        // Where the person is comes from their phone, with this one question. It is never taken from the model.
        const found = await user.rpc('nearby_places', { lat: location.lat, lng: location.lng, radius_m: NEARBY_RADIUS_M, match_count: NEARBY_ROWS });
        const allowed = new Map((await saves(found.rows.map((row) => String(row.item_id)))).map((save) => [save.id, save]));
        const near = found.rows.filter((row) => allowed.has(String(row.item_id)) && number(row.place_lat) !== null && number(row.place_lng) !== null);
        run.nearby = near.map((row) => ({
          place_id: String(row.place_id),
          item_id: String(row.item_id),
          name: String(row.name),
          neighborhood: text(row.neighborhood),
          lat: row.place_lat as number,
          lng: row.place_lng as number,
          distance_m: Math.round(Number(row.distance_m)),
        }));
        const rows = near.map((row) => ({
          place_id: row.place_id,
          item_id: row.item_id,
          name: row.name,
          neighborhood: row.neighborhood,
          note: row.note,
          distance_m: Math.round(Number(row.distance_m)),
          from_save: allowed.get(String(row.item_id))!.title,
        }));
        const total = context.scoped ? rows.length : (number(found.rows[0]?.total_count) ?? rows.length);
        // Nothing within reach: the closest saved places, wherever they are, so the answer can name one.
        // They are for the words only; no map is drawn for places half a world away.
        const nearest = rows.length === 0 ? await nearestBeyond() : null;
        const output = nearest ? { rows, total, nearest, within_km: NEARBY_RADIUS_M / 1000 } : { rows, total };
        const city = location.place?.split(',').at(-1)?.trim() || null;
        return { output, outcome: { steps: stepsFor('nearby_places', input, { ...output, place: location.place, city }), found: rows.length > 0 } };
      },
    );
  }

  if (context.web === 'stand-in') {
    tools.web_search = define('web_search', 'Search the web for facts that are not in the saves.', z.object({ query: z.string().min(1).max(400) }), async (input) => {
      const counted = await claimWebSearch(context);
      const sources = counted ? fakeWebSources(input.query) : [];
      const output = counted ? { sources } : { sources, note: 'The web is not available right now.' };
      return { output, outcome: counted ? { web: sources, steps: stepsFor('web_search', input, output) } : {} };
    });
  }

  return tools;
}

/** Wraps a tool so its outcome reaches the thread and its result reaches the stand-in model. */
function definer(run: ToolRun) {
  return <S extends z.ZodType>(name: string, description: string, inputSchema: S, work: (input: z.infer<S>) => Promise<{ output: unknown; outcome: Outcome }>) =>
    tool({
      description,
      inputSchema,
      execute: async (input: z.infer<S>, options: { toolCallId: string }) => {
        const { output, outcome } = await work(input);
        run.outcomes.set(options.toolCallId, outcome);
        run.results.push({ tool: name, input, output });
        return output;
      },
    });
}

// ------------------------------------------------------------------ M18: Ask edits a save

const BUSY = 'Scribe is writing this save again. Try again when it is done.';
const NO_SUCH_SAVE = 'There is no such save here. Edit only the save this question is about, or one found or shown in this conversation.';

/**
 * `get_writeup` reads a save's write-up as numbered blocks; `edit_save` puts the person's change
 * in at once. Both go through the caller's token and the chips, as every tool does. An edit is
 * only for a save the question is about (its chip), or one this conversation found or showed,
 * and only for a save that is ready and not being written again. What the save said before goes
 * to `item_revisions` first, so every edit that is stored has its Undo; the save is then chunked
 * again so Ask finds the new words, and put back as it was when that cannot be queued.
 */
function editTools(context: ToolContext, run: ToolRun, define: ReturnType<typeof definer>, saves: (ids: readonly string[]) => Promise<Save[]>): ToolSet {
  const { user } = context;

  /** The save, when this conversation may edit it: the caller's, inside the chips, and named by a chip, found in this run or shown before. */
  async function editable(itemId: string): Promise<Save | null> {
    const id = itemId.toLowerCase();
    const named = context.filters.item_ids?.some((chipped) => chipped.toLowerCase() === id) ?? false;
    const seen = named || run.saves.has(id) || context.shown.has(id);
    if (!seen) return null;
    const [save] = await saves([id]);
    return save ?? null;
  }

  const readRow = async (id: string) => (await user.select(`items?id=eq.${id}&deleted_at=is.null&select=id,status,rewriting,updated_at,${WRITEUP_COLUMNS}`)).rows[0];

  return {
    get_writeup: define(
      'get_writeup',
      'Read a save’s write-up to edit it: its title, its summary line and its blocks, numbered from 0. Call it before edit_save.',
      z.object({ item_id: Uuid }),
      async (input) => {
        const save = await editable(input.item_id);
        const row = save ? await readRow(save.id) : undefined;
        if (!save || !row) return { output: { error: NO_SUCH_SAVE }, outcome: {} };
        const writeup = writeupOf(row);
        if (writeup.article === null || typeof writeup.article !== 'object') return { output: { error: 'This save has no write-up to edit.' }, outcome: {} };
        const output = { item_id: save.id, type: save.type, title: writeup.title ?? save.title, dek: writeup.dek, blocks: writeupBlocks(writeup.article), places: save.places.map((place) => place.name) };
        return { output, outcome: { steps: stepsFor('get_writeup', input, output), found: true } };
      },
    ),

    edit_save: define(
      'edit_save',
      'Change a save’s title, summary line or write-up, at once; the person can undo it. Give only what changes. blocks is the whole new list: {"keep": i} keeps block i, {"keep": i, "text": "..."} rewords it, a block with its type is new.',
      z.object({
        item_id: Uuid,
        title: z.string().max(200).nullable().optional().describe('The new title. Leave out to keep it.'),
        dek: z.string().max(2000).nullable().optional().describe('The new summary line; "" for none. Leave out to keep it.'),
        blocks: z.array(EditedBlock).max(400).nullable().optional().describe('The whole new list of blocks. Leave out to keep them.'),
        summary: z.string().trim().min(1).max(120).describe('One short line on what changed, for the person: "Shortened the summary".'),
      }),
      async (input) => {
        const refuse = (error: string) => ({ output: { error }, outcome: {} });
        if (!context.reindex) {
          console.error('an edit was refused: chat has no queue settings', { missing: context.queueMissing });
          return refuse('Editing saves is not available right now. Say so in one sentence.');
        }
        const save = await editable(input.item_id);
        const row = save ? await readRow(save.id) : undefined;
        if (!save || !row) return refuse(NO_SUCH_SAVE);
        // A save being read or written again is about to get new words: an edit now would be lost.
        if (row.status !== 'ready' || row.rewriting === true) return refuse(BUSY);
        const before = writeupOf(row);
        const result = applyWriteupEdit(before, input, { places: save.places.map((place) => place.name) });
        if (!result.ok) return refuse(result.reason);
        const { after } = result;

        // The words from before go first, so an edit that is stored always has its Undo.
        const revisionId = context.uuid();
        const kept = await user.insert('item_revisions', { id: revisionId, user_id: context.userId, item_id: save.id, before, after_digest: writeupDigest(after), summary: input.summary });
        if (!kept.ok) return refuse('The edit could not be saved. Say so, and suggest trying again.');
        const abandon = () => user.update(`item_revisions?id=eq.${revisionId}`, { undone_at: new Date().toISOString() });

        // Only while the save is as it was read: not being written again, and not changed since.
        const unchanged = typeof row.updated_at === 'string' ? `&updated_at=eq.${encodeURIComponent(row.updated_at)}` : '';
        const written = await user.update(`items?id=eq.${save.id}&status=eq.ready&rewriting=is.false&deleted_at=is.null${unchanged}`, { ...after }, true);
        if (!written.ok || written.rows.length === 0) {
          await abandon();
          return refuse(BUSY);
        }
        if (!(await context.reindex(save.id))) {
          // Stored words that Ask cannot find would be half an edit, so the save goes back as it was.
          await user.update(`items?id=eq.${save.id}`, { ...before });
          await abandon();
          return refuse('The edit could not be saved. Say so, and suggest trying again.');
        }
        run.saves.delete(save.id);

        const title = after.title ?? save.title;
        const card: Card = { kind: 'edit', item_id: save.id, revision_id: revisionId, title, summary: input.summary, undone: false };
        const output = { edited: { item_id: save.id, title, summary: input.summary } };
        return { output, outcome: { steps: stepsFor('edit_save', input, output), cards: [card], found: true } };
      },
    ),
  };
}

/** Counts one web search against the day's limit. False when the limit is reached. */
export async function claimWebSearch(context: Pick<ToolContext, 'server' | 'userId' | 'usageDay'>): Promise<boolean> {
  const counted = await context.server.rpc('claim_chat_usage', { p_user_id: context.userId, p_day: context.usageDay, p_field: 'web_searches', p_limit: WEB_SEARCHES_PER_DAY });
  return counted.ok && counted.data === true;
}
