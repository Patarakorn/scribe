// The rules behind the capture sheet (PRD 6.2). No React and nothing native here, so it can be tested.
import type { CaptureCreate } from '@scribe/shared/capture';
import { shortDate } from '@scribe/shared/dates';
import { typeLabel, type CaptureType, type ItemType } from '@scribe/shared/items';

import type { IconName } from '@/components/icon';

export type SourceKey = 'camera' | 'photos' | 'files' | 'link' | 'note' | 'voice' | 'record' | 'chat';
export type Source = { key: SourceKey; label: string; hint: string; icon: IconName; available: boolean };

/** The eight tiles, in the board's order. Links arrive in M5 and recording in M6; until then they are drawn but do nothing. */
export const SOURCES: readonly Source[] = [
  { key: 'camera', label: 'Camera', hint: '', icon: 'camera', available: true },
  { key: 'photos', label: 'Photos', hint: 'Screenshots', icon: 'photo', available: true },
  { key: 'files', label: 'Files', hint: 'PDFs, slides', icon: 'file', available: true },
  { key: 'link', label: 'Paste link', hint: 'YouTube, web', icon: 'link', available: false },
  { key: 'note', label: 'Note', hint: 'Type it in', icon: 'pencil', available: true },
  { key: 'voice', label: 'Voice note', hint: '', icon: 'mic', available: false },
  { key: 'record', label: 'Record', hint: 'Lecture, meeting', icon: 'rec', available: false },
  { key: 'chat', label: 'AI chat', hint: 'Link, transcript', icon: 'chat', available: true },
];

export type CaptureStep = 'home' | 'camera' | 'note' | 'chat';

export function canSaveText(text: string): boolean {
  return text.trim().length > 0;
}

export function draftFromText(type: 'note' | 'chat', text: string): { type: 'note' | 'chat'; text: string } {
  return { type, text: text.trim() };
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
  file?: CaptureFile;
  batchId?: string;
  /** Areas picked on the card before the capture was sent. */
  areaIds?: string[];
};

/** The `create` request for a capture. `triageImage` is the small picture, base64, when there is one. */
export function buildCreate(input: CaptureInput, triageImage: string | null): CaptureCreate {
  const request: CaptureCreate = {
    action: 'create',
    id: input.id,
    captured_at: input.capturedAt,
    timezone: input.timezone,
    type: input.type,
  };
  if (input.text !== undefined) request.text = input.text;
  if (input.file) {
    const { name, mime, bytes, width, height } = input.file;
    request.original = { name, mime, bytes, ...(width && height ? { width, height } : {}) };
  }
  if (triageImage) request.triage_image = triageImage;
  if (input.batchId) request.batch_id = input.batchId;
  if (input.areaIds?.length) request.area_ids = input.areaIds;
  return request;
}
