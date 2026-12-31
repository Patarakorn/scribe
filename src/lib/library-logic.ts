// Everything the Areas screens show, kept as one cached value: Areas, saves, and which save is in which Area.
// Live changes from the server and the app's own optimistic changes are applied to it here.
import { coverNote as plainCoverNote, type CoverStatus, COVER_STATUSES } from '@scribe/shared/covers';
import { localDate, shortDate } from '@scribe/shared/dates';
import { type AreaFilter, areaFilterOf, FILE_KINDS, type FileKind, fileKind } from '@scribe/shared/files';
import { ITEM_STATUSES, ITEM_TYPES, typeLabel, type ItemStatus, type ItemType } from '@scribe/shared/items';

export type AreaRow = {
  id: string;
  name: string;
  emoji: string;
  cover_style: string;
  cover_path: string | null;
  cover_status: CoverStatus;
  /** Where the subject sits in the cover, as an image position. */
  cover_focus: string | null;
  /** The pictures to choose from after a Regenerate. */
  cover_alternates: string[];
  created_by: string;
  sort: number;
  created_at: string;
  /** What goes in the Area (M13). Scribe keeps it until the person writes it themselves. Absent in a library kept from before M13. */
  summary?: string | null;
  summary_edited?: boolean;
};

export type ItemRow = {
  id: string;
  type: ItemType;
  status: ItemStatus;
  error: string | null;
  title: string | null;
  dek: string | null;
  /** How the save opens: article, list, thread, event or media_only. */
  view: string | null;
  thumb_path: string | null;
  original_path: string | null;
  original_mime: string | null;
  original_name: string | null;
  source_url: string | null;
  import_batch_id: string | null;
  hidden_in_areas: boolean;
  /** True while the article is written again around a changed context note. */
  rewriting: boolean;
  /** A recording's length, once it has been stopped. */
  duration_seconds: number | null;
  captured_at: string;
};

export type LinkRow = { item_id: string; area_id: string };
/** One save offered to be combined with, or linked to, another (PRD 10.4). A guide lists its sources the same way. */
export type RelationRow = { id: string; parent_item_id: string; child_item_id: string; kind: 'combined' | 'linked'; status: 'proposed' | 'accepted' | 'declined'; reason: string | null; /** True on the rows that list a save's pages (M14). */ in_guide?: boolean | null };
export type GoalLinkRow = { item_id: string; goal_id: string };
/**
 * `placeItemIds`: the saves that hold places, which is what gives an Area its Map.
 * `relations`: proposals and what came of them. `goalLinks`: which save helps which goal.
 */
export type Library = { areas: AreaRow[]; items: ItemRow[]; links: LinkRow[]; placeItemIds?: string[]; relations?: RelationRow[]; goalLinks?: GoalLinkRow[] };

export const EMPTY_LIBRARY: Library = { areas: [], items: [], links: [] };

export const AREA_COLUMNS = 'id,name,emoji,cover_style,cover_path,cover_status,cover_focus,cover_alternates,created_by,sort,created_at,summary,summary_edited';
export const ITEM_COLUMNS =
  'id,type,status,error,title,dek,view,thumb_path,original_path,original_mime,original_name,source_url,import_batch_id,hidden_in_areas,rewriting,duration_seconds,captured_at';

/** A capture still on the phone: it has no server row yet, or the row is not to be trusted yet. */
export type WaitingItem = ItemRow & { areaIds: string[] };

// ---------------------------------------------------------------- rows

export type RowKind = 'reading' | 'failed' | 'queued' | 'ready' | 'recording';

export function rowKind(item: Pick<ItemRow, 'status'>, waiting: boolean): RowKind {
  if (waiting) return 'queued';
  if (item.status === 'ready') return 'ready';
  // Still being recorded: its own row, which opens the recorder (PRD 8.2).
  if (item.status === 'recording') return 'recording';
  return item.status === 'failed' ? 'failed' : 'reading';
}

/** "Screenshot · just now" while reading; afterwards "Screenshot · Today" or "Screenshot · Dec 18". */
export function rowMeta(item: Pick<ItemRow, 'type' | 'captured_at'>, kind: RowKind, now: Date, timeZone: string): string {
  const label = typeLabel(item.type);
  if (kind === 'reading') return `${label} · just now`;
  const captured = new Date(item.captured_at);
  const today = localDate(captured, timeZone) === localDate(now, timeZone);
  return `${label} · ${today ? 'Today' : shortDate(captured, timeZone)}`;
}

export type SaveRow = { item: ItemRow; kind: RowKind };

/** An Area's saves, newest first, with captures still on the phone shown in the Area picked for them. */
export function areaRows(library: Library, areaId: string, waiting: readonly WaitingItem[]): SaveRow[] {
  const waitingIds = new Set(waiting.map((item) => item.id));
  const here = new Set(library.links.filter((link) => link.area_id === areaId).map((link) => link.item_id));
  const rows: SaveRow[] = [
    ...waiting.filter((item) => item.areaIds.includes(areaId)).map((item) => ({ item: stripWaiting(item), kind: 'queued' as const })),
    // A save that went into a combined guide steps back: the guide is listed, and the save stays in Files.
    ...library.items.filter((item) => here.has(item.id) && !waitingIds.has(item.id) && !item.hidden_in_areas).map((item) => ({ item, kind: rowKind(item, false) })),
  ];
  return rows.sort((a, b) => b.item.captured_at.localeCompare(a.item.captured_at));
}

function stripWaiting({ areaIds: _areaIds, ...item }: WaitingItem): ItemRow {
  return item;
}

// ---------------------------------------------------------------- Areas grid

export function countLabel(count: number): string {
  return `${count} ${count === 1 ? 'save' : 'saves'}`;
}

export type AreaCard = {
  area: AreaRow;
  count: number;
  countLabel: string;
  /** The words on a plain cover. */
  coverNote: string;
  /** A cover is being painted: the card shimmers. */
  painting: boolean;
};

export function areaCards(library: Library, waiting: readonly WaitingItem[]): AreaCard[] {
  const live = new Set(library.items.filter((item) => !item.hidden_in_areas).map((item) => item.id));
  const members = new Map<string, Set<string>>();
  const add = (areaId: string, itemId: string) => {
    if (!members.has(areaId)) members.set(areaId, new Set());
    members.get(areaId)!.add(itemId);
  };
  for (const link of library.links) if (live.has(link.item_id)) add(link.area_id, link.item_id);
  for (const item of waiting) for (const areaId of item.areaIds) add(areaId, item.id);
  return [...library.areas]
    .sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at))
    .map((area) => {
      const count = members.get(area.id)?.size ?? 0;
      const status = area.cover_status ?? 'none';
      return {
        area,
        count,
        countLabel: countLabel(count),
        coverNote: plainCoverNote({ count, status, hasCover: Boolean(area.cover_path) }),
        painting: status === 'painting',
      };
    });
}

// ---------------------------------------------------------------- Area detail: chips and Gallery

export function filterRows(rows: readonly SaveRow[], filter: AreaFilter): SaveRow[] {
  return filter === 'all' ? [...rows] : rows.filter((row) => areaFilterOf(row.item.type) === filter);
}

/** The Gallery holds saves that have been read and have a picture. Recordings and chats never do. */
export function galleryRows(rows: readonly SaveRow[]): SaveRow[] {
  return rows.filter((row) => row.kind === 'ready' && Boolean(row.item.thumb_path) && row.item.type !== 'recording' && row.item.type !== 'chat');
}

/** True when a save in this Area holds places, which is what the Map shows. */
export function areaHasPlaces(library: Library, areaId: string): boolean {
  const places = new Set(library.placeItemIds ?? []);
  return places.size > 0 && library.links.some((link) => link.area_id === areaId && places.has(link.item_id));
}

// ---------------------------------------------------------------- Files (PRD 6.11)

export type FileFilter = 'all' | FileKind;
export type FileRow = { item: ItemRow; kind: RowKind; areaNames: string[]; /** A page of a save that is there (M14). */ page: boolean };

export function fileCounts(library: Library): Record<FileFilter, number> {
  const counts = { all: library.items.length } as Record<FileFilter, number>;
  for (const kind of FILE_KINDS) counts[kind] = 0;
  for (const item of library.items) counts[fileKind(item.type)] += 1;
  return counts;
}

/**
 * The save this one is a page of, when that save is there: a page of a combined save, or
 * something added to a recording. Null for a save of its own, and for one whose save is gone.
 */
export function pageParent(library: Library, itemId: string): string | null {
  const row = (library.relations ?? []).find((entry) => entry.child_item_id === itemId && entry.kind === 'combined' && entry.status === 'accepted' && entry.in_guide === true && library.items.some((item) => item.id === entry.parent_item_id));
  return row?.parent_item_id ?? null;
}

/** Every save, newest first, whether or not it shows in an Area. */
export function fileRows(library: Library, filter: FileFilter): FileRow[] {
  const order = new Map([...library.areas].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at)).map((area, index) => [area.id, { index, name: area.name }]));
  const homes = new Map<string, { index: number; name: string }[]>();
  for (const link of library.links) {
    const area = order.get(link.area_id);
    if (!area) continue;
    if (!homes.has(link.item_id)) homes.set(link.item_id, []);
    homes.get(link.item_id)!.push(area);
  }
  return library.items
    .filter((item) => filter === 'all' || fileKind(item.type) === filter)
    .sort((a, b) => b.captured_at.localeCompare(a.captured_at))
    .map((item) => ({
      item,
      kind: rowKind(item, false),
      areaNames: (homes.get(item.id) ?? []).sort((a, b) => a.index - b.index).map((area) => area.name),
      // A page is deleted with its save, or after it has been taken out of it: never from under it.
      page: pageParent(library, item.id) !== null,
    }));
}

// ---------------------------------------------------------------- Related: the same Area, when Scribe found nothing nearer

export function relatedItems(library: Library, itemId: string, limit = 4): ItemRow[] {
  const home = library.links.find((link) => link.item_id === itemId)?.area_id;
  if (!home) return [];
  const there = new Set(library.links.filter((link) => link.area_id === home).map((link) => link.item_id));
  return library.items.filter((item) => item.id !== itemId && there.has(item.id) && item.status === 'ready' && !item.hidden_in_areas).slice(0, limit);
}

// ---------------------------------------------------------------- the app's own changes

export function putItem(library: Library, item: ItemRow): Library {
  const at = library.items.findIndex((row) => row.id === item.id);
  const items = at < 0 ? [...library.items, item] : library.items.map((row, index) => (index === at ? item : row));
  return { ...library, items };
}

export function putArea(library: Library, area: AreaRow): Library {
  const at = library.areas.findIndex((row) => row.id === area.id);
  const areas = at < 0 ? [...library.areas, area] : library.areas.map((row, index) => (index === at ? area : row));
  return { ...library, areas };
}

/** Files a save under exactly these Areas. */
export function setItemAreas(library: Library, itemId: string, areaIds: readonly string[]): Library {
  return {
    ...library,
    links: [...library.links.filter((link) => link.item_id !== itemId), ...areaIds.map((area_id) => ({ item_id: itemId, area_id }))],
  };
}

/**
 * Of the Areas a save was just filed into, the ones still showing a plain cover. Only for a save
 * that has been read: one still being read gets the cover from the pipeline's last stage.
 */
export function areasWaitingForCover(library: Library, itemId: string, areaIds: readonly string[]): string[] {
  if (library.items.find((item) => item.id === itemId)?.status !== 'ready') return [];
  return areaIds.filter((id) => {
    const area = library.areas.find((row) => row.id === id);
    return Boolean(area) && !area!.cover_path && (area!.cover_status === 'none' || area!.cover_status === 'failed');
  });
}

export function itemAreaIds(library: Library, itemId: string): string[] {
  return library.links.filter((link) => link.item_id === itemId).map((link) => link.area_id);
}

export function removeItems(library: Library, itemIds: readonly string[]): Library {
  const gone = new Set(itemIds);
  return { ...library, items: library.items.filter((item) => !gone.has(item.id)), links: library.links.filter((link) => !gone.has(link.item_id)) };
}

export function removeArea(library: Library, areaId: string): Library {
  return { ...library, areas: library.areas.filter((area) => area.id !== areaId), links: library.links.filter((link) => link.area_id !== areaId) };
}

// ---------------------------------------------------------------- live changes

export type Change = { table: string; eventType: 'INSERT' | 'UPDATE' | 'DELETE'; new: Record<string, unknown>; old: Record<string, unknown> };

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function toItem(row: Record<string, unknown>): ItemRow | null {
  const { id, type, status, captured_at } = row;
  if (typeof id !== 'string' || typeof captured_at !== 'string') return null;
  if (!(ITEM_TYPES as readonly unknown[]).includes(type) || !(ITEM_STATUSES as readonly unknown[]).includes(status)) return null;
  return {
    id,
    type: type as ItemType,
    status: status as ItemStatus,
    error: text(row.error),
    title: text(row.title),
    dek: text(row.dek),
    view: text(row.view),
    thumb_path: text(row.thumb_path),
    original_path: text(row.original_path),
    original_mime: text(row.original_mime),
    original_name: text(row.original_name),
    source_url: text(row.source_url),
    import_batch_id: text(row.import_batch_id),
    hidden_in_areas: row.hidden_in_areas === true,
    rewriting: row.rewriting === true,
    duration_seconds: typeof row.duration_seconds === 'number' ? row.duration_seconds : null,
    captured_at,
  };
}

function toArea(row: Record<string, unknown>): AreaRow | null {
  const { id, name, emoji, created_at } = row;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof emoji !== 'string' || typeof created_at !== 'string') return null;
  return {
    id,
    name,
    emoji,
    cover_style: text(row.cover_style) ?? 'painting',
    cover_path: text(row.cover_path),
    cover_status: (COVER_STATUSES as readonly unknown[]).includes(row.cover_status) ? (row.cover_status as CoverStatus) : 'none',
    cover_focus: text(row.cover_focus),
    cover_alternates: Array.isArray(row.cover_alternates) ? row.cover_alternates.filter((path): path is string => typeof path === 'string') : [],
    created_by: text(row.created_by) ?? 'user',
    sort: typeof row.sort === 'number' ? row.sort : 0,
    created_at,
    // "What goes here" (M13): without these the server's echo of a typed line wiped it from the phone.
    summary: text(row.summary),
    summary_edited: row.summary_edited === true,
  };
}

/**
 * Applies one change heard from the server. Hearing a change twice, or one the app has already
 * made itself, leaves the library as it is. Only the columns the app shows are kept.
 */
export function applyChange(library: Library, change: Change): Library {
  const gone = change.eventType === 'DELETE' || Boolean(change.new.deleted_at);

  if (change.table === 'items') {
    const id = text(gone ? (change.new.id ?? change.old.id) : change.new.id);
    if (gone) return id && library.items.some((item) => item.id === id) ? removeItems(library, [id]) : library;
    const item = toItem(change.new);
    return item ? putItem(library, item) : library;
  }

  if (change.table === 'areas') {
    const id = text(gone ? (change.new.id ?? change.old.id) : change.new.id);
    if (gone) return id && library.areas.some((area) => area.id === id) ? removeArea(library, id) : library;
    const area = toArea(change.new);
    return area ? putArea(library, area) : library;
  }

  if (change.table === 'item_areas') {
    const row = change.eventType === 'DELETE' ? change.old : change.new;
    const item_id = text(row.item_id);
    const area_id = text(row.area_id);
    if (!item_id || !area_id) return library;
    const has = library.links.some((link) => link.item_id === item_id && link.area_id === area_id);
    if (change.eventType === 'DELETE') {
      return has ? { ...library, links: library.links.filter((link) => !(link.item_id === item_id && link.area_id === area_id)) } : library;
    }
    return has ? library : { ...library, links: [...library.links, { item_id, area_id }] };
  }

  if (change.table === 'item_relations') {
    const relations = library.relations ?? [];
    if (change.eventType === 'DELETE') {
      const id = text(change.old.id);
      return id && relations.some((row) => row.id === id) ? { ...library, relations: relations.filter((row) => row.id !== id) } : library;
    }
    const row = toRelation(change.new);
    if (!row) return library;
    const at = relations.findIndex((entry) => entry.id === row.id);
    return { ...library, relations: at < 0 ? [...relations, row] : relations.map((entry, index) => (index === at ? row : entry)) };
  }

  if (change.table === 'item_goals') {
    const row = change.eventType === 'DELETE' ? change.old : change.new;
    const item_id = text(row.item_id);
    const goal_id = text(row.goal_id);
    if (!item_id || !goal_id) return library;
    const goalLinks = library.goalLinks ?? [];
    const has = goalLinks.some((link) => link.item_id === item_id && link.goal_id === goal_id);
    if (change.eventType === 'DELETE') return has ? { ...library, goalLinks: goalLinks.filter((link) => !(link.item_id === item_id && link.goal_id === goal_id)) } : library;
    return has ? library : { ...library, goalLinks: [...goalLinks, { item_id, goal_id }] };
  }

  return library;
}

export function toRelation(row: Record<string, unknown>): RelationRow | null {
  const { id, parent_item_id, child_item_id, kind, status } = row;
  if (typeof id !== 'string' || typeof parent_item_id !== 'string' || typeof child_item_id !== 'string') return null;
  if ((kind !== 'combined' && kind !== 'linked') || (status !== 'proposed' && status !== 'accepted' && status !== 'declined')) return null;
  return { id, parent_item_id, child_item_id, kind, status, reason: text(row.reason) };
}
