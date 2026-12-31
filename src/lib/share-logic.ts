// What Scribe and its share card agree on (PRD 6.14). The card is a small Swift program that runs
// inside another app: it cannot sign in, so Scribe leaves it a capture token, and when the card
// cannot reach the server it leaves Scribe the link or the picture. All of it lives in the App
// Group's folder:
//
//   share/config.json        the capture token, the project's address and the Areas (app writes)
//   share/outbox/<id>.json   a link or a picture the card kept (card writes, app sends and removes)
//   share/outbox/<id>.jpg    that picture, already made small enough to send (M15)
//   share/inbox/…            pictures "Save to Scribe" handed over (M15, quick-capture-logic.ts)
import { AREA_NAME_MAX, isSingleEmoji } from '@scribe/shared/areas';
import { MAX_SHARE_AREAS } from '@scribe/shared/capture';
import { parseLink } from '@scribe/shared/links';

import { draftFromLink, type CaptureFile } from '@/lib/capture-logic';
import { newEntry, type OutboxEntry } from '@/lib/outbox-logic';

/** The folder the app and the card both reach. The same name is in app.json and the card's target. */
export const APP_GROUP = 'group.com.percemato.scribe';
export const SHARE_FOLDER = 'share';
export const SHARE_CONFIG_FILE = 'config.json';
export const SHARE_OUTBOX_FOLDER = 'outbox';
/** Where "Save to Scribe" leaves a picture for the compose sheet (M15). */
export const SHARE_INBOX_FOLDER = 'inbox';

const VERSION = 1;
const MAX_AREAS = 40;
/** The same length as a context note (PRD 6.5), which is what the note becomes. */
const MAX_NOTE_CHARS = 4000;
const MAX_UNREVOKED = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The same shape the `capture` function accepts. */
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export type ShareArea = { id: string; name: string; emoji: string };

export type ShareConfig = {
  v: 1;
  /** The project's address and its public key. Neither is a secret: both ship inside the app. */
  url: string;
  key: string;
  /** Where the database lives, so the function runs beside it. */
  region: string;
  /** The capture token. It can save a link or a picture and settle that save, nothing else. */
  token: string;
  user_id: string;
  /** The row in `devices` that holds the token's hash, so signing out can remove it. */
  device_id: string;
  areas: ShareArea[];
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** A capture token from random bytes: 32 of them, written in letters that are safe in a header. */
export function captureTokenFrom(bytes: Uint8Array): string {
  if (bytes.length < 32) throw new Error('a capture token needs 32 random bytes');
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index]!;
    const b = bytes[index + 1];
    const c = bytes[index + 2];
    out += BASE64URL[a >> 2]! + BASE64URL[((a & 3) << 4) | ((b ?? 0) >> 4)]!;
    if (b !== undefined) out += BASE64URL[((b & 15) << 2) | ((c ?? 0) >> 6)]!;
    if (c !== undefined) out += BASE64URL[c & 63]!;
  }
  return out;
}

/** The Areas the card can show, in the order of the Areas screen. */
export function shareAreas(areas: readonly { id: string; name: string; emoji: string; sort: number; created_at: string }[]): ShareArea[] {
  return [...areas]
    .sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at))
    .slice(0, MAX_AREAS)
    .map(({ id, name, emoji }) => ({ id, name, emoji }));
}

export function buildShareConfig(input: { url: string; key: string; region: string; token: string; userId: string; deviceId: string; areas: readonly ShareArea[] }): ShareConfig {
  return { v: VERSION, url: input.url, key: input.key, region: input.region, token: input.token, user_id: input.userId, device_id: input.deviceId, areas: input.areas.slice(0, MAX_AREAS).map(({ id, name, emoji }) => ({ id, name, emoji })) };
}

function readArea(value: unknown): ShareArea | null {
  if (!isRecord(value) || !isId(value.id) || typeof value.name !== 'string' || !value.name) return null;
  return { id: value.id, name: value.name, emoji: typeof value.emoji === 'string' ? value.emoji : '' };
}

/** The stored config, or null when there is none the card could use. */
export function parseShareConfig(text: string | null | undefined): ShareConfig | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.v !== VERSION) return null;
  const { url, key, region, token, user_id, device_id } = raw;
  if (typeof url !== 'string' || !/^https?:\/\/[^\s/]+/i.test(url)) return null;
  if (typeof key !== 'string' || !key || typeof token !== 'string' || !TOKEN.test(token)) return null;
  if (!isId(user_id) || !isId(device_id)) return null;
  const areas = (Array.isArray(raw.areas) ? raw.areas : []).map(readArea).filter((area): area is ShareArea => area !== null);
  return { v: VERSION, url, key, region: typeof region === 'string' ? region : '', token, user_id, device_id, areas: areas.slice(0, MAX_AREAS) };
}

/** True when the stored token belongs to this person on this project, so it can stay. */
export function configFits(config: ShareConfig | null, now: { url: string; key: string; userId: string }): config is ShareConfig {
  return config !== null && config.user_id === now.userId && config.url === now.url && config.key === now.key;
}

/**
 * A token row the server may still know although this phone has dropped the token: signing out
 * with no connection, or a session that ended by itself. Only the two ids are kept, never the
 * token, so the row can be removed the next time that person is signed in here.
 */
export type Unrevoked = { user_id: string; device_id: string };

export function parseUnrevoked(text: string | null | undefined): Unrevoked[] {
  if (!text) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const list: Unrevoked[] = [];
  for (const entry of raw) if (isRecord(entry) && isId(entry.user_id) && isId(entry.device_id)) list.push({ user_id: entry.user_id, device_id: entry.device_id });
  return list.slice(-MAX_UNREVOKED);
}

export function addUnrevoked(list: readonly Unrevoked[], entry: Unrevoked): Unrevoked[] {
  const rest = list.filter((known) => known.device_id !== entry.device_id);
  return [...rest, { user_id: entry.user_id, device_id: entry.device_id }].slice(-MAX_UNREVOKED);
}

/** The rows this person can now have removed. The one the card is using stays. */
export function leftBehind(list: readonly Unrevoked[], userId: string, inUse: string | null): string[] {
  return list.filter((entry) => entry.user_id === userId && entry.device_id !== inUse).map((entry) => entry.device_id);
}

/**
 * What the card asks of a save it kept beyond the save itself (M17): Cancel was pressed, so the
 * save is taken back if Scribe has it and never sent if not; or a new Area was named for it.
 */
export type CardWishes = { cancelled?: true; newArea?: { name: string; emoji: string } };

function cardWishes(raw: Record<string, unknown>): CardWishes {
  const name = typeof raw.new_area_name === 'string' ? raw.new_area_name.trim().slice(0, AREA_NAME_MAX).trim() : '';
  const emoji = typeof raw.new_area_emoji === 'string' && isSingleEmoji(raw.new_area_emoji) ? raw.new_area_emoji : '📁';
  return { ...(raw.cancelled === true ? { cancelled: true as const } : {}), ...(name ? { newArea: { name, emoji } } : {}) };
}

/** A link the card kept because it could not reach Scribe. */
export type SharedLink = { id: string; userId: string; url: string; capturedAt: string; timezone: string; areaIds: string[]; note: string | null } & CardWishes;

export function parseSharedLink(text: string | null | undefined): SharedLink | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.v !== VERSION || !isId(raw.id) || !isId(raw.user_id)) return null;
  if (typeof raw.url !== 'string' || !parseLink(raw.url)) return null;
  if (typeof raw.captured_at !== 'string' || Number.isNaN(Date.parse(raw.captured_at))) return null;
  const timezone = typeof raw.timezone === 'string' && raw.timezone ? raw.timezone : 'UTC';
  const areaIds = (Array.isArray(raw.area_ids) ? raw.area_ids : []).filter(isId).slice(0, MAX_SHARE_AREAS);
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, MAX_NOTE_CHARS) : null;
  return { id: raw.id, userId: raw.user_id, url: raw.url, capturedAt: new Date(raw.captured_at).toISOString(), timezone, areaIds, note, ...cardWishes(raw) };
}

/** The shared link as a capture in Scribe's own outbox, which sends it like a pasted link. */
export function entryFromShare(shared: SharedLink, online: boolean): OutboxEntry | null {
  const draft = draftFromLink(shared.url);
  if (!draft) return null;
  const entry = newEntry({ id: shared.id, type: draft.type, capturedAt: shared.capturedAt, timezone: shared.timezone, url: draft.url, ...(shared.areaIds.length > 0 ? { areaIds: shared.areaIds } : {}) }, online);
  // The card kept it and said so ("Saved on this iPhone"): a day's limit holds it, never drops it.
  return { ...entry, promised: true, ...(shared.note ? { note: shared.note } : {}) };
}

/**
 * A picture the card kept (M15): no connection, the day's limit, or a server that did not answer.
 * The card has already made it a JPEG no longer than 2048 pixels, which sits beside this file as
 * `<id>.jpg`. `type` is the card's guess (a PNG is a screenshot), as the photo picker guesses.
 */
export type SharedImage = {
  id: string;
  userId: string;
  /** The JPEG beside the JSON: always `<id>.jpg`, never a path. */
  file: string;
  name: string;
  type: 'photo' | 'screenshot';
  capturedAt: string;
  timezone: string;
  areaIds: string[];
  note: string | null;
  /** Pictures shared in one go share a batch, so they stay together where saves are listed by import. */
  batchId: string | null;
} & CardWishes;

export function parseSharedImage(text: string | null | undefined): SharedImage | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || raw.v !== VERSION || raw.kind !== 'image' || !isId(raw.id) || !isId(raw.user_id)) return null;
  if (raw.file !== `${raw.id}.jpg`) return null;
  if (typeof raw.captured_at !== 'string' || Number.isNaN(Date.parse(raw.captured_at))) return null;
  const timezone = typeof raw.timezone === 'string' && raw.timezone ? raw.timezone : 'UTC';
  const areaIds = (Array.isArray(raw.area_ids) ? raw.area_ids : []).filter(isId).slice(0, MAX_SHARE_AREAS);
  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, MAX_NOTE_CHARS) : null;
  const name = typeof raw.name === 'string' ? (raw.name.split(/[\\/]/).pop() ?? '').trim().slice(0, 255) : '';
  return {
    id: raw.id,
    userId: raw.user_id,
    file: raw.file,
    name: name || raw.file,
    type: raw.type === 'screenshot' ? 'screenshot' : 'photo',
    capturedAt: new Date(raw.captured_at).toISOString(),
    timezone,
    areaIds,
    note,
    batchId: isId(raw.batch_id) ? raw.batch_id : null,
    ...cardWishes(raw),
  };
}

/** What a file in the card's outbox is. One written before M15 has no `kind` and is a link. */
export type Shared = { kind: 'link'; link: SharedLink } | { kind: 'image'; image: SharedImage };

export function parseShared(text: string | null | undefined): Shared | null {
  const image = parseSharedImage(text);
  if (image) return { kind: 'image', image };
  const link = parseSharedLink(text);
  return link ? { kind: 'link', link } : null;
}

/**
 * The kept picture as a capture in Scribe's own outbox, which sends it like a photo picked in the
 * app. `file` is the picture after the app's own conversion (src/lib/image.ts), in the app's
 * folders: the card's copy is removed once this entry is kept.
 */
export function entryFromSharedImage(shared: SharedImage, file: CaptureFile, online: boolean): OutboxEntry {
  const entry = newEntry(
    { id: shared.id, type: shared.type, capturedAt: shared.capturedAt, timezone: shared.timezone, file, ...(shared.batchId ? { batchId: shared.batchId } : {}), ...(shared.areaIds.length > 0 ? { areaIds: shared.areaIds } : {}), ...(shared.note ? { note: shared.note } : {}) },
    online,
  );
  // The card kept it and said so ("Saved on this iPhone"): a day's limit holds it, never drops it.
  return { ...entry, promised: true };
}
