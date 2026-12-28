// GENERATED from packages/shared/src/files.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// How saves are grouped and named in lists: the kinds on the Files screen (PRD 6.11), the filter
// chips in an Area (PRD 6.4), the name a save is stored under and the caption under a row.
import { shortDate } from './dates.ts';
import { type ItemType, typeLabel } from './items.ts';
import { lengthLabel } from './recording.ts';

export const FILE_KINDS = ['images', 'links', 'documents', 'recordings', 'chats', 'notes'] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const KIND_LABELS: Record<FileKind, string> = { images: 'Images', links: 'Links', documents: 'Documents', recordings: 'Recordings', chats: 'AI chats', notes: 'Notes' };
const KIND_OF: Record<ItemType, FileKind> = {
  screenshot: 'images',
  photo: 'images',
  reel: 'links',
  video: 'links',
  article: 'links',
  document: 'documents',
  recording: 'recordings',
  chat: 'chats',
  note: 'notes',
};

export const fileKindLabel = (kind: FileKind): string => KIND_LABELS[kind];
export const fileKind = (type: ItemType): FileKind => KIND_OF[type];

export const AREA_FILTERS = ['all', 'videos', 'screenshots', 'documents', 'chats', 'recordings'] as const;
export type AreaFilter = (typeof AREA_FILTERS)[number];

const FILTER_LABELS: Record<AreaFilter, string> = { all: 'All', videos: 'Videos', screenshots: 'Screenshots', documents: 'Documents', chats: 'Chats', recordings: 'Recordings' };
const FILTER_OF: Record<ItemType, Exclude<AreaFilter, 'all'>> = {
  reel: 'videos',
  video: 'videos',
  screenshot: 'screenshots',
  photo: 'screenshots',
  document: 'documents',
  note: 'documents',
  article: 'documents',
  chat: 'chats',
  recording: 'recordings',
};

export const areaFilterLabel = (filter: AreaFilter): string => FILTER_LABELS[filter];
export const areaFilterOf = (type: ItemType): Exclude<AreaFilter, 'all'> => FILTER_OF[type];

type Named = { type: ItemType; original_name: string | null; source_url: string | null; captured_at: string; title?: string | null };

/** The name a save is kept under: its file name, else its title, else what it is and the day it was saved. */
export function storedName(item: Named, timeZone: string): string {
  const date = shortDate(new Date(item.captured_at), timeZone);
  if (item.type === 'note') return `Typed note, ${date}`;
  if (item.type === 'chat') return `AI chat ${item.source_url ? 'link' : 'transcript'}, ${date}`;
  const name = item.original_name?.trim();
  if (name) return name;
  if (item.type === 'recording') return `Recording ${date}`;
  return item.title?.trim() || `${typeLabel(item.type)}, ${date}`;
}

type Dated = { type: ItemType; captured_at: string; duration_seconds?: number | null };

/** "Screenshot · Dec 18": the caption under a row in an Area. */
export function rowMetaLine(item: Dated, timeZone: string): string {
  return `${typeLabel(item.type)} · ${shortDate(new Date(item.captured_at), timeZone)}`;
}

/** "Screenshot, Dec 18": how the Original row names what was saved. */
export function originalLabel(item: Dated & { source_url?: string | null }, timeZone: string): string {
  const date = shortDate(new Date(item.captured_at), timeZone);
  if (item.type === 'chat') return `AI chat ${item.source_url ? 'link' : 'transcript'}, ${date}`;
  return `${typeLabel(item.type)}, ${date}`;
}

/** "Screenshot · Dec 18 · in Fun": the caption under a row in Files. */
export function fileMeta(item: Dated, areaNames: readonly string[], timeZone: string): string {
  const base = rowMetaLine(item, timeZone);
  // A recording also says how long it runs: "Recording · Dec 20 · 48 min · in School".
  const timed = item.type === 'recording' && item.duration_seconds ? `${base} · ${lengthLabel(item.duration_seconds)}` : base;
  return areaNames.length > 0 ? `${timed} · in ${areaNames.join(', ')}` : timed;
}

export const filesCount = (count: number): string => (count === 1 ? '1 file' : `${count} files`);
