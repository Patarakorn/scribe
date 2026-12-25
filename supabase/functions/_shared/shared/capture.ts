// GENERATED from packages/shared/src/capture.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The contract between the app and the `capture` Edge Function.
import { z } from 'zod';

import { CAPTURE_TYPES } from './items.ts';
import type { TriageResult } from './triage.ts';

/** PRD section 14: 25 MB per image or PDF. The storage bucket enforces the same limit. */
export const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;
/** The small picture sent along for triage, base64. About 300 KB. */
export const MAX_TRIAGE_IMAGE_CHARS = 400_000;

const Original = z.object({
  name: z.string().trim().min(1).max(255),
  mime: z.enum(['image/jpeg', 'application/pdf']),
  bytes: z.number().int().positive().max(MAX_ORIGINAL_BYTES),
  width: z.number().int().positive().max(20_000).optional(),
  height: z.number().int().positive().max(20_000).optional(),
});

const Create = z
  .object({
    action: z.literal('create'),
    /** Made on the phone, so sending the same capture twice saves it once. */
    id: z.uuid(),
    captured_at: z.iso.datetime(),
    timezone: z.string().min(1).max(64),
    type: z.enum(CAPTURE_TYPES),
    text: z.string().max(MAX_TEXT_CHARS).optional(),
    original: Original.optional(),
    triage_image: z.string().max(MAX_TRIAGE_IMAGE_CHARS).regex(/^[A-Za-z0-9+/]+=*$/).optional(),
    batch_id: z.uuid().optional(),
    /** Areas the person already picked (an offline capture). Triage then only looks for a reminder. */
    area_ids: z.array(z.uuid()).max(5).optional(),
  })
  .superRefine((value, context) => {
    const text = value.type === 'note' || value.type === 'chat';
    if (text) {
      if (!value.text || value.text.trim().length === 0) context.addIssue({ code: 'custom', path: ['text'], message: 'text is required' });
      return;
    }
    if (!value.original) {
      context.addIssue({ code: 'custom', path: ['original'], message: 'file details are required' });
      return;
    }
    const wanted = value.type === 'document' ? 'application/pdf' : 'image/jpeg';
    if (value.original.mime !== wanted) context.addIssue({ code: 'custom', path: ['original', 'mime'], message: `must be ${wanted}` });
    if (value.type !== 'document' && (!value.original.width || !value.original.height)) {
      context.addIssue({ code: 'custom', path: ['original'], message: 'an image needs its size' });
    }
  });

const Uploaded = z.object({ action: z.literal('uploaded'), id: z.uuid() });
const Retry = z.object({ action: z.literal('retry'), id: z.uuid() });
/** Sent when the capture sheet opens: wakes the function and its connections. Saves nothing. */
const Warm = z.object({ action: z.literal('warm') });


/** PRD 6.5: the note under "Your context". */
export const MAX_CONTEXT_NOTE_CHARS = 4000;
/** Saves the context note of a save that has been read and writes its article again. An empty note clears it. */
const Rewrite = z.object({ action: z.literal('rewrite'), id: z.uuid(), note: z.string().max(MAX_CONTEXT_NOTE_CHARS) });
/** Regenerate cover: paints new pictures for one Area. */
const Cover = z.object({ action: z.literal('cover'), area_id: z.uuid() });
/** After Delete Area: files the saves it left with no Area. `item_ids` are the saves that were in it. */
const Refile = z.object({ action: z.literal('refile'), area_id: z.uuid(), item_ids: z.array(z.uuid()).min(1).max(200) });

export const CaptureRequest = z.union([Create, Uploaded, Retry, Warm, Rewrite, Cover, Refile]);
export type CaptureRequest = z.infer<typeof CaptureRequest>;
export type CaptureCreate = z.infer<typeof Create>;

export type CaptureReminder = { id: string; title: string; due_date: string | null; due_time: string | null };

export type CaptureResponse = {
  id: string;
  status: 'queued' | 'failed';
  /** Where the save was filed. Empty when Scribe was unsure. */
  area_ids: string[];
  triage: TriageResult | null;
  reminder: CaptureReminder | null;
  duplicate?: true;
};

export type RewriteResponse = { id: string; status: 'rewriting' | 'saved' };
export type CoverResponse = { area_id: string; status: 'painting' };
export type RefileResponse = { moves: { item_id: string; area_id: string }[]; created: { id: string; name: string; emoji: string } | null };

/** Every file of a save lives under the owner's folder, which is what storage policies check. */
export function storagePaths(userId: string, itemId: string, mime: string): { original: string; thumb: string | null } {
  const pdf = mime === 'application/pdf';
  return {
    original: `${userId}/${itemId}/original.${pdf ? 'pdf' : 'jpg'}`,
    thumb: pdf ? null : `${userId}/${itemId}/thumb.jpg`,
  };
}

export const BUCKET_ORIGINALS = 'originals';
export const BUCKET_DERIVED = 'derived';
