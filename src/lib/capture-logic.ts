// The rules behind the capture sheet (PRD 6.2). No React and nothing native here, so it can be tested.
import type { CaptureCreate } from '@scribe/shared/capture';
import { looksLikeChatTranscript } from '@scribe/shared/chat';
import { shortDate } from '@scribe/shared/dates';
import { isLinkType, typeLabel, type CaptureType, type ItemType } from '@scribe/shared/items';
import { findLink, linkLabel, parseLink, type LinkType } from '@scribe/shared/links';

import type { IconName } from '@/components/icon';

export type SourceKey = 'camera' | 'photos' | 'files' | 'link' | 'note' | 'voice' | 'record' | 'reminder';
/** A tile: an icon and a label, with no line under it (M18: Perce asked for the hints to go). */
export type Source = { key: SourceKey; label: string; icon: IconName; available: boolean };

/**
 * The eight tiles, in the board's order. M18: AI chat gave its place to Reminder (a share link
 * from ChatGPT, Claude or Gemini goes in Paste link, a pasted transcript in Note).
 */
export const SOURCES: readonly Source[] = [
  { key: 'camera', label: 'Camera', icon: 'camera', available: true },
  { key: 'photos', label: 'Photos', icon: 'photo', available: true },
  { key: 'files', label: 'Files', icon: 'file', available: true },
  { key: 'link', label: 'Paste link', icon: 'link', available: true },
  { key: 'note', label: 'Note', icon: 'pencil', available: true },
  { key: 'voice', label: 'Voice note', icon: 'mic', available: true },
  { key: 'record', label: 'Record', icon: 'rec', available: true },
  { key: 'reminder', label: 'Reminder', icon: 'bell', available: true },
];

export type CaptureStep = 'home' | 'camera' | 'note' | 'link' | 'record' | 'reminder';

/**
 * The row above the tiles when a link is on the clipboard. It does not show the address: reading
 * the clipboard to show it would make iOS ask "Allow Paste?" every time the sheet opens. Apple's
 * own Paste button in the row reads it without asking.
 */
export const CLIPBOARD_ROW = { title: 'Paste link', caption: 'Link on your clipboard' } as const;
export const NOT_A_LINK = 'That doesn’t look like a link.';

/** The link in what was typed or pasted: the whole text as an address, or the first address inside it. */
export function draftFromLink(text: string): { type: LinkType; url: string } | null {
  const link = parseLink(text) ?? findLink(text);
  return link ? { type: link.type, url: link.url } : null;
}

export function canSaveLink(text: string): boolean {
  return draftFromLink(text) !== null;
}

export function canSaveText(text: string): boolean {
  return text.trim().length > 0;
}

/**
 * What the Note step saves. A conversation pasted into it is saved as an AI chat, as the AI chat
 * tile saved it before M18 gave that tile's place to Reminder; anything else is a note, word for
 * word. A note added to a save (M14) is always a note: it becomes part of that save.
 */
export function draftFromText(text: string, { adding = false }: { adding?: boolean } = {}): { type: 'note' | 'chat'; text: string } {
  const trimmed = text.trim();
  return { type: !adding && looksLikeChatTranscript(trimmed) ? 'chat' : 'note', text: trimmed };
}

/** iOS screenshots are PNG files; everything else picked from Photos is a photo. */
export function pickedType(asset: { mimeType?: string | null; fileName?: string | null }): 'screenshot' | 'photo' {
  if (asset.mimeType?.toLowerCase() === 'image/png') return 'screenshot';
  if (!asset.mimeType && asset.fileName?.toLowerCase().endsWith('.png')) return 'screenshot';
  return 'photo';
}

/** The sheet closes when it is dragged past this, as on the board. */
export const SHEET_CLOSE_DRAG = 110;
const FLICK_VELOCITY = 600;
const FLICK_MIN_DRAG = 12;

/** Past 110 pt, or a quick flick down: a flick should not have to travel the whole way. */
export function shouldCloseSheet(dragY: number, velocityY: number): boolean {
  'worklet';
  if (dragY > SHEET_CLOSE_DRAG) return true;
  return dragY >= FLICK_MIN_DRAG && velocityY >= FLICK_VELOCITY;
}

/** How long a warm-up of the capture function is taken to last. An idle function is put to sleep after a few minutes. */
export const WARM_EVERY_MS = 60_000;

/**
 * Opening the capture sheet wakes the capture function, so the save that follows does not pay for its start-up.
 * Once a minute is enough.
 */
export function shouldWarm(lastWarmedAt: number | null, now: number): boolean {
  return lastWarmedAt === null || now - lastWarmedAt >= WARM_EVERY_MS;
}

/** The file name kept with a capture. A camera photo has none of its own. */
export function captureName(type: CaptureType, picked: string | null | undefined, capturedAt: string, timeZone: string): string {
  const name = picked?.trim();
  if (name) return name;
  return `${typeLabel(type)} ${shortDate(new Date(capturedAt), timeZone)}.${type === 'document' ? 'pdf' : 'jpg'}`;
}

type Named = { type: ItemType; original_name: string | null; source_url: string | null; captured_at: string };

/** What a save is called before it has a title: on waiting and failed rows. */
export function rawName(item: Named, timeZone: string): string {
  const date = shortDate(new Date(item.captured_at), timeZone);
  if (item.type === 'note') return `Typed note, ${date}`;
  if (item.type === 'chat') return `AI chat ${item.source_url ? 'link' : 'transcript'}, ${date}`;
  if (isLinkType(item.type) && item.source_url) return linkLabel(item.source_url);
  return item.original_name?.trim() || `${typeLabel(item.type)}, ${date}`;
}

const TYPE_ICONS: Record<ItemType, IconName> = {
  reel: 'video',
  video: 'video',
  screenshot: 'photo',
  photo: 'photo',
  document: 'file',
  chat: 'chat',
  recording: 'wave',
  note: 'note',
  article: 'link',
};

/** The icon drawn in place of a picture. */
export function typeIcon(type: ItemType): IconName {
  return TYPE_ICONS[type];
}

export type CaptureFile = {
  /** Where the converted original sits on the phone. Never sent. */
  uri: string;
  name: string;
  mime: 'image/jpeg' | 'application/pdf';
  bytes: number;
  width?: number;
  height?: number;
  thumbUri?: string;
  triageUri?: string;
};

export type CaptureInput = {
  id: string;
  type: CaptureType;
  capturedAt: string;
  timezone: string;
  text?: string;
  /** A link save: the address. Any `text` beside it is the person's note about it. */
  url?: string;
  file?: CaptureFile;
  batchId?: string;
  /** Areas picked on the card before the capture was sent. */
  areaIds?: string[];
  /** What the person wrote about a link or a file. It travels with the capture, so Scribe files by it (M13). */
  note?: string;
  /** Photos saved together: the context they share, sent with each of them (M13). */
  context?: string;
  /** "Add to this save" (M14): the save this one is added to. It is hidden from the start and no reminder is suggested from it. */
  joins?: string;
};

/** Whether a capture's note is sent with its `create`: a link's and a file's are, a typed note has only its own words. */
const carriesNote = (input: Pick<CaptureInput, 'file' | 'url' | 'text'>) => (input.file !== undefined || input.url !== undefined) && input.text === undefined;

/**
 * The note still to be saved once the server has the capture: one typed while the create was on
 * its way (`pending`), or one the create could not carry. A note that travelled with the create
 * is already on the save, and was read when it was filed.
 *
 * `duplicate`: the server already had this capture (the share card made it, or a first try got
 * through unheard) and took nothing from this request, its note included. So the note is saved
 * on its own, as it was before notes travelled with the create.
 */
export function noteAfterCreate(entry: Pick<CaptureInput, 'file' | 'url' | 'text' | 'note'>, pending: string | undefined, duplicate = false): string | null {
  const typed = pending?.trim();
  const note = entry.note?.trim();
  if (duplicate) return typed || note || null;
  if (typed) return typed === note && carriesNote(entry) ? null : typed;
  return note && !carriesNote(entry) ? note : null;
}

/** The `create` request for a capture. `triageImage` is the small picture, base64, when there is one. */
export function buildCreate(input: CaptureInput, triageImage: string | null): CaptureCreate {
  const request: CaptureCreate = {
    action: 'create',
    id: input.id,
    captured_at: input.capturedAt,
    timezone: input.timezone,
    type: input.type,
  };
  const note = input.note?.trim();
  if (input.text !== undefined) request.text = input.text;
  // For a link or a file, the text sent along is the person's note about it.
  else if (note && carriesNote(input)) request.text = note;
  if (input.url !== undefined) request.url = input.url;
  if (input.file) {
    const { name, mime, bytes, width, height } = input.file;
    request.original = { name, mime, bytes, ...(width && height ? { width, height } : {}) };
  }
  if (triageImage) request.triage_image = triageImage;
  if (input.batchId) request.batch_id = input.batchId;
  if (input.batchId && input.file && input.context?.trim()) request.context = input.context.trim();
  if (input.areaIds?.length) request.area_ids = input.areaIds;
  if (input.joins) request.joins = input.joins;
  return request;
}
