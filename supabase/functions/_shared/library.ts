// Reading a person's library with their own token: saves with their Areas, places and list, an
// article as plain text, and the open reminders. `chat` (the Ask screen) and `mcp` (another app
// the person connected) both read through here, so they see the same things the same way.
//
// Every read goes through the `Rest` client it is given, which carries the caller's token, so
// row-level security decides what comes back. A save that is not the caller's, not ready or
// deleted is simply absent.
import type { Rest, Row } from './rest.ts';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How much of a save's text is read out at once. */
export const READ_CHARS = 6000;

export type Area = { id: string; name: string; emoji: string };

/** `lost`: looked for and not found, so it has no pin. */
export type Place = { id: string; name: string; neighborhood: string | null; note: string | null; lat: number | null; lng: number | null; lost: boolean };
export type Save = {
  id: string;
  type: string;
  title: string;
  dek: string | null;
  view: string | null;
  captured_at: string;
  source_url: string | null;
  thumb_path: string | null;
  duration_seconds: number | null;
  area_ids: string[];
  areas: string[];
  /** The same Areas as their chips read: emoji and name. */
  area_tags: { name: string; emoji: string }[];
  places: Place[];
  list: { id: string; text: string; done: boolean }[];
  /**
   * Only read when the save's content is asked for. `pages`: for a save made of several (photos
   * saved together, an accepted offer), each one by its name and what the person wrote about it.
   * `attached`: for a recording (M14), what was added to it, the same way, with the second it was
   * attached at (null for one added afterwards).
   */
  body?: {
    text: string;
    marks: { time: number; label: string }[];
    note: string | null;
    pages: { label: string; note: string | null }[];
    attached: { label: string; at_seconds: number | null; note: string | null }[];
  };
};

/** The most pages of one save that are read out, and the most of one page's note. */
export const PAGES_AT_MOST = 40;
export const PAGE_NOTE_CHARS = 4000;

export const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
export const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
export const list = (ids: readonly string[]) => `in.(${ids.join(',')})`;

/** An article as plain reading text: paragraphs, numbered places, timestamps and exercises in order. */
export function articleText(article: unknown, raw: string | null): string {
  const blocks = Array.isArray((article as { blocks?: unknown } | null)?.blocks) ? ((article as { blocks: Row[] }).blocks) : [];
  const lines = blocks
    .map((block) => {
      switch (block.type) {
        case 'p':
        case 'h':
          return text(block.text);
        case 'q':
          return text(block.text) ? `“${block.text}”${text(block.attribution) ? ` (${block.attribution})` : ''}` : null;
        case 'place':
          return `${block.number}. ${block.name}${text(block.neighborhood) ? ` (${block.neighborhood})` : ''}${text(block.text) ? `: ${block.text}` : ''}`;
        case 'ts':
          return `[${block.at}] ${block.title}${text(block.text) ? `: ${block.text}` : ''}`;
        case 'ex':
          return [text(block.name), text(block.sets), text(block.cue), text(block.at) ? `[${block.at}]` : null].filter(Boolean).join(', ');
        case 'img':
          return text(block.caption);
        default:
          return null;
      }
    })
    .filter(Boolean);
  const body = lines.length > 0 ? lines.join('\n') : (raw ?? '');
  return body.length > READ_CHARS ? `${body.slice(0, READ_CHARS)}…` : body;
}

/**
 * The caller's ready saves among these ids, in the order the Data API returns them, each with
 * its Areas (those in `areaById` only), places and list. `ids` are ids already checked against
 * `UUID`: they go into the address of the request.
 */
export async function readSaves(user: Pick<Rest, 'select'>, ids: readonly string[], areaById: ReadonlyMap<string, Area>, withBody: boolean): Promise<Save[]> {
  const columns = `id,type,title,dek,view,captured_at,source_url,thumb_path,duration_seconds${withBody ? ',article,raw_text,context_note,view_data' : ''}`;
  const [items, links, places, actionables] = await Promise.all([
    user.select(`items?id=${list(ids)}&status=eq.ready&deleted_at=is.null&select=${columns}`),
    user.select(`item_areas?item_id=${list(ids)}&select=item_id,area_id`),
    user.select(`places?item_id=${list(ids)}&removed_at=is.null&select=id,item_id,ord,name,neighborhood,note,lat,lng,geocode_status&order=ord.asc`),
    user.select(`actionables?item_id=${list(ids)}&select=id,item_id,ord,text,done&order=ord.asc`),
  ]);
  return items.rows.map((item) => {
    const id = String(item.id);
    const areaIds = links.rows.filter((link) => link.item_id === id && areaById.has(String(link.area_id))).map((link) => String(link.area_id));
    const save: Save = {
      id,
      type: String(item.type),
      title: text(item.title) ?? 'Untitled',
      dek: text(item.dek),
      view: text(item.view),
      captured_at: String(item.captured_at),
      source_url: text(item.source_url),
      thumb_path: text(item.thumb_path),
      duration_seconds: number(item.duration_seconds),
      area_ids: areaIds,
      areas: areaIds.map((areaId) => areaById.get(areaId)!.name),
      area_tags: areaIds.map((areaId) => ({ name: areaById.get(areaId)!.name, emoji: areaById.get(areaId)!.emoji })),
      places: places.rows
        .filter((place) => place.item_id === id)
        .map((place) => ({ id: String(place.id), name: String(place.name), neighborhood: text(place.neighborhood), note: text(place.note), lat: number(place.lat), lng: number(place.lng), lost: place.geocode_status === 'not_found' })),
      list: actionables.rows.filter((row) => row.item_id === id).map((row) => ({ id: String(row.id), text: String(row.text), done: row.done === true })),
    };
    if (withBody) {
      const marks = (item.article as { marks?: unknown } | null)?.marks;
      const pages = (item.article as { pages?: unknown } | null)?.pages;
      const attached = (item.view_data as { attached?: unknown } | null)?.attached;
      save.body = {
        text: articleText(item.article, text(item.raw_text)),
        marks: Array.isArray(marks) ? (marks as { time: number; label: string }[]).filter((mark) => typeof mark?.time === 'number') : [],
        note: text(item.context_note),
        // Only the name and the note. The save behind a page (`item_id`) and its file (`path`) stay where they are.
        pages: (Array.isArray(pages) ? (pages as unknown[]) : [])
          .filter((page): page is Row => typeof page === 'object' && page !== null && text((page as Row).label) !== null)
          .slice(0, PAGES_AT_MOST)
          .map((page) => ({ label: String(page.label), note: text(page.note)?.slice(0, PAGE_NOTE_CHARS) ?? null })),
        // The same for what was attached to a recording, with its second: never the save behind it (`item_id`), its file
        // (`path`, `bucket`), or the deck the recording's slide spans are of (`view_data.slides`).
        attached: (Array.isArray(attached) ? (attached as unknown[]) : [])
          .filter((thing): thing is Row => typeof thing === 'object' && thing !== null && text((thing as Row).label) !== null)
          .slice(0, PAGES_AT_MOST)
          .map((thing) => {
            const second = number(thing.t);
            return { label: String(thing.label), at_seconds: second !== null && second >= 0 ? Math.floor(second) : null, note: text(thing.note)?.slice(0, PAGE_NOTE_CHARS) ?? null };
          }),
      };
    }
    return save;
  });
}

/** The person's Areas, in the order the app shows them, each with the line about what it holds (M13). */
export const AREAS_PATH = 'areas?deleted_at=is.null&select=id,name,emoji,summary,sort&order=sort.asc';
/** An Area's line is at most this long in the database; a tool says no more of it either. */
export const AREA_LINE_CHARS = 280;

/** The reminders a person has open, soonest first. */
export const openRemindersPath = (limit = 20) => `reminders?status=eq.open&deleted_at=is.null&select=id,title,due_date,due_time,repeat_rule,source_item_id&order=due_date.asc&limit=${limit}`;
