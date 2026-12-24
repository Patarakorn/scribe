// Everything the Areas screens show, kept as one cached value: Areas, saves, and which save is in which Area.
// Live changes from the server and the app's own optimistic changes are applied to it here.
import { localDate, shortDate } from '@scribe/shared/dates';
import { ITEM_STATUSES, ITEM_TYPES, typeLabel, type ItemStatus, type ItemType } from '@scribe/shared/items';

export type AreaRow = {
  id: string;
  name: string;
  emoji: string;
  cover_style: string;
  cover_path: string | null;
  created_by: string;
  sort: number;
  created_at: string;
};

export type ItemRow = {
  id: string;
  type: ItemType;
  status: ItemStatus;
  error: string | null;
  title: string | null;
  dek: string | null;
  thumb_path: string | null;
  original_name: string | null;
  source_url: string | null;
  import_batch_id: string | null;
  captured_at: string;
};

export type LinkRow = { item_id: string; area_id: string };
export type Library = { areas: AreaRow[]; items: ItemRow[]; links: LinkRow[] };

export const EMPTY_LIBRARY: Library = { areas: [], items: [], links: [] };

export const AREA_COLUMNS = 'id,name,emoji,cover_style,cover_path,created_by,sort,created_at';
export const ITEM_COLUMNS = 'id,type,status,error,title,dek,thumb_path,original_name,source_url,import_batch_id,captured_at';

/** A capture still on the phone: it has no server row yet, or the row is not to be trusted yet. */
export type WaitingItem = ItemRow & { areaIds: string[] };

// ---------------------------------------------------------------- rows

export type RowKind = 'reading' | 'failed' | 'queued' | 'ready';

export function rowKind(item: Pick<ItemRow, 'status'>, waiting: boolean): RowKind {
  if (waiting) return 'queued';
  if (item.status === 'ready') return 'ready';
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
    ...library.items.filter((item) => here.has(item.id) && !waitingIds.has(item.id)).map((item) => ({ item, kind: rowKind(item, false) })),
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

/**
 * The words on an Area that has no cover picture. Covers are painted from M2 on, so an Area with
 * saves shows a plain cover and no note until then.
 */
export function coverNote(count: number): string {
  return count === 0 ? 'Cover comes with the first save' : '';
}

export type AreaCard = { area: AreaRow; count: number; countLabel: string; coverNote: string };

export function areaCards(library: Library, waiting: readonly WaitingItem[]): AreaCard[] {
  const live = new Set(library.items.map((item) => item.id));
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
      return { area, count, countLabel: countLabel(count), coverNote: coverNote(count) };
    });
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
    thumb_path: text(row.thumb_path),
    original_name: text(row.original_name),
    source_url: text(row.source_url),
    import_batch_id: text(row.import_batch_id),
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
    created_by: text(row.created_by) ?? 'user',
    sort: typeof row.sort === 'number' ? row.sort : 0,
    created_at,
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

  return library;
}
