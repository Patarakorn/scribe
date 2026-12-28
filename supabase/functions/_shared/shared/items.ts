// GENERATED from packages/shared/src/items.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Saves: their types, statuses and the labels rows show (PRD section 5).
import { shortDate } from './dates.ts';

export const ITEM_TYPES = ['reel', 'video', 'screenshot', 'photo', 'document', 'chat', 'recording', 'note', 'article'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

/** What the capture sheet and the share card can create. Recordings arrive with their milestone. */
export const CAPTURE_TYPES = ['screenshot', 'photo', 'document', 'note', 'chat', 'reel', 'video', 'article'] as const;
export type CaptureType = (typeof CAPTURE_TYPES)[number];

/** `recording` is a recording still being made: its segments arrive one by one and nothing reads it yet. */
export const ITEM_STATUSES = ['recording', 'queued', 'extracting', 'understanding', 'embedding', 'ready', 'failed'] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** The views the pipeline can choose. The rest (follow-along, deck) arrive with their milestones. */
export const PIPELINE_VIEWS = ['article', 'list', 'thread', 'event', 'media_only', 'transcript', 'map'] as const;
export type PipelineView = (typeof PIPELINE_VIEWS)[number];

const LABELS: Record<ItemType, string> = {
  reel: 'Reel',
  video: 'Video',
  screenshot: 'Screenshot',
  photo: 'Photo',
  document: 'Document',
  chat: 'Chat',
  recording: 'Recording',
  note: 'Note',
  article: 'Article',
};

export function typeLabel(type: ItemType): string {
  return LABELS[type];
}

const SOURCES: Record<ItemType, string> = {
  reel: 'From a reel',
  video: 'From a video',
  screenshot: 'From a screenshot',
  photo: 'From a photo',
  document: 'From a PDF in Files',
  chat: 'From an AI chat',
  recording: 'From a recording',
  note: 'From a note you typed',
  article: 'From a web page',
};

/** "From a screenshot, saved Dec 24", dated in the person's own time zone. */
export function sourceLine(type: ItemType, capturedAt: string, timeZone: string): string {
  return `${SOURCES[type]}, saved ${shortDate(new Date(capturedAt), timeZone)}`;
}

export const isLinkType = (type: string): type is 'reel' | 'video' | 'article' => type === 'reel' || type === 'video' || type === 'article';
export const isVideoType = (type: string): type is 'reel' | 'video' => type === 'reel' || type === 'video';
export const isImageType = (type: string): type is 'screenshot' | 'photo' => type === 'screenshot' || type === 'photo';
