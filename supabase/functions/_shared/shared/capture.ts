// GENERATED from packages/shared/src/capture.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The contract between the app and the `capture` Edge Function.
import { z } from 'zod';

import { AREA_EMOJI_MAX, AREA_NAME_MAX, isSingleEmoji } from './areas.ts';

import { TextEdits } from './edits.ts';
import { CAPTURE_TYPES, isLinkType } from './items.ts';
import { LINK_TYPES, MAX_URL_CHARS, parseLink } from './links.ts';
import { FACT_MAX, type FactOffer } from './memory.ts';
import { MAX_OVERLAP_SECONDS, MAX_RECORDING_SECONDS, MAX_SEGMENT_SECONDS, RECORDING_SLACK_SECONDS } from './recording.ts';
import { RELATION_KINDS } from './relate.ts';
import type { TriageResult } from './triage.ts';

/** PRD section 14: 25 MB per image or PDF. The storage bucket enforces the same limit. */
export const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;
export const MAX_TEXT_CHARS = 200_000;
/** PRD 6.5: the note under "Your context". The words sent with a link are that note. */
export const MAX_CONTEXT_NOTE_CHARS = 4000;
/** The Areas a share card may leave picked: its suggestions and any from More… (M17). As many as `create` files a save in. */
export const MAX_SHARE_AREAS = 5;
/** The small picture sent along for triage, base64. About 300 KB. */
export const MAX_TRIAGE_IMAGE_CHARS = 400_000;
/**
 * The 256-pixel thumbnail the share card sends with a picture (M15), base64. About 90 KB: the
 * card has no session to upload it with, so the server keeps it. The app uploads its own.
 */
export const MAX_THUMB_CHARS = 120_000;
/**
 * The longest side, in pixels, of a thumbnail the server keeps for the card. The card makes
 * its own 256 pixels; twice that is still a thumbnail, and anything larger is not one.
 */
export const MAX_THUMB_SIDE = 512;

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
    /** A note's or a chat's own words. With a link or a file it is the person's note about the save (M13). */
    text: z.string().max(MAX_TEXT_CHARS).optional(),
    /** A pasted or shared link. The server decides the type from the address; `text`, when sent with it, is the person's note about it. */
    url: z.string().max(MAX_URL_CHARS).optional(),
    original: Original.optional(),
    triage_image: z.string().max(MAX_TRIAGE_IMAGE_CHARS).regex(/^[A-Za-z0-9+/]+=*$/).optional(),
    /** The share card's thumbnail of a picture, as a JPEG in base64 (M15). The app never sends one. */
    thumb: z.string().min(4).max(MAX_THUMB_CHARS).regex(/^[A-Za-z0-9+/]+=*$/).optional(),
    batch_id: z.uuid().optional(),
    /**
     * Photos saved together (M13): the context they share. Triage reads it with each photo; it is
     * kept on the one save they become (`combine`), not on the photo. A photo sent with it stays
     * out of its Area and is suggested no reminder, since it is a page of that save.
     */
    context: z.string().max(MAX_CONTEXT_NOTE_CHARS).optional(),
    /** Areas the person already picked (an offline capture). Triage then only looks for a reminder. */
    area_ids: z.array(z.uuid()).max(5).optional(),
    /**
     * "Add to this save" (M14): the save this capture is on its way to join. It stays out of its
     * Area and is suggested no reminder, since it is a page of that save; `combine` with `into`
     * is what joins them.
     */
    joins: z.uuid().optional(),
  })
  .superRefine((value, context) => {
    // Only a picture has a thumbnail: a link, a note and a PDF are sent without one.
    if (value.thumb !== undefined && (value.url !== undefined || value.original?.mime !== 'image/jpeg' || value.type === 'note' || value.type === 'chat' || isLinkType(value.type))) {
      context.addIssue({ code: 'custom', path: ['thumb'], message: 'a thumbnail goes with a picture' });
    }
    if (value.joins === value.id) context.addIssue({ code: 'custom', path: ['joins'], message: 'a save does not join itself' });
    if (value.url !== undefined || isLinkType(value.type)) {
      if (!(LINK_TYPES as readonly string[]).includes(value.type)) context.addIssue({ code: 'custom', path: ['url'], message: 'this type has no link' });
      else if (!value.url || !parseLink(value.url)) context.addIssue({ code: 'custom', path: ['url'], message: 'a web link is required' });
      else if ((value.text?.length ?? 0) > MAX_CONTEXT_NOTE_CHARS) context.addIssue({ code: 'custom', path: ['text'], message: 'a note about a link is a context note' });
      return;
    }
    const text = value.type === 'note' || value.type === 'chat';
    if (value.context !== undefined && (text || !value.batch_id)) context.addIssue({ code: 'custom', path: ['context'], message: 'a shared context goes with a file of a batch' });
    if (text) {
      if (!value.text || value.text.trim().length === 0) context.addIssue({ code: 'custom', path: ['text'], message: 'text is required' });
      return;
    }
    if (!value.original) {
      context.addIssue({ code: 'custom', path: ['original'], message: 'file details are required' });
      return;
    }
    if ((value.text?.length ?? 0) > MAX_CONTEXT_NOTE_CHARS) context.addIssue({ code: 'custom', path: ['text'], message: 'a note about a file is a context note' });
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


/**
 * Saves the context note of a save and, when it has been read, writes its article again. An empty
 * note clears it. A save that is already being written again takes no other note: the answer is
 * 409 `busy` and nothing is stored (the same note sent twice is answered `rewriting`).
 */
const Rewrite = z.object({ action: z.literal('rewrite'), id: z.uuid(), note: z.string().max(MAX_CONTEXT_NOTE_CHARS) });
/** The words of a ready save, changed by the person (M12). Only the parts that changed are sent. */
const Edit = z.object({ action: z.literal('edit'), id: z.uuid(), edits: TextEdits });
/** "Rewrite from the original": drops the person's edits to the words and writes the save again. */
const RewriteOriginal = z.object({ action: z.literal('rewrite_original'), id: z.uuid() });
/** Regenerate cover: paints new pictures for one Area. */
const Cover = z.object({ action: z.literal('cover'), area_id: z.uuid() });
/** After Delete Area: files the saves it left with no Area. `item_ids` are the saves that were in it. */
const Refile = z.object({ action: z.literal('refile'), area_id: z.uuid(), item_ids: z.array(z.uuid()).min(1).max(200) });

/**
 * Sent by the share card's Send (since M17; before, when its two seconds ran out): the Areas left
 * selected, the note typed, and a new Area named on the card, which the save goes into too.
 */
const ShareSettle = z.object({
  action: z.literal('share_settle'),
  id: z.uuid(),
  area_ids: z.array(z.uuid()).max(MAX_SHARE_AREAS),
  note: z.string().max(MAX_CONTEXT_NOTE_CHARS).nullable(),
  new_area_name: z.string().trim().min(1).max(AREA_NAME_MAX).optional(),
  new_area_emoji: z.string().max(AREA_EMOJI_MAX).refine(isSingleEmoji).optional(),
});
/** The share card's Cancel (M17): the save it made a moment ago is taken back. */
const ShareCancel = z.object({ action: z.literal('share_cancel'), id: z.uuid() });

/** PRD 6.3: the title on the recorder, which is the save's title until Scribe is asked for another. */
export const MAX_RECORDING_TITLE_CHARS = 120;
const RecordingTitle = z.string().trim().min(1).max(MAX_RECORDING_TITLE_CHARS);
const LATEST_SECOND = MAX_RECORDING_SECONDS + RECORDING_SLACK_SECONDS;

/** The recorder opened: makes the save, in the `recording` state, so its segments have something to belong to. */
const RecordStart = z.object({
  action: z.literal('record_start'),
  /** Made on the phone, so a start sent twice makes one recording. */
  id: z.uuid(),
  captured_at: z.iso.datetime(),
  timezone: z.string().min(1).max(64),
  title: RecordingTitle,
  title_edited: z.boolean().optional(),
  /** A voice note recorded to be added to a save (M14): it stays out of its Area, as a capture that joins one does. */
  joins: z.uuid().optional(),
}).refine((value) => value.joins !== value.id, { path: ['joins'], message: 'a save does not join itself' });

/**
 * One segment's audio is in storage. Times are seconds on the recording's own clock, which stops
 * while it is paused. Where the file is kept is worked out by the server, never sent.
 */
const RecordSegment = z
  .object({
    action: z.literal('segment'),
    id: z.uuid(),
    ord: z.number().int().min(0).max(2000),
    t_start: z.number().min(0).max(LATEST_SECOND),
    t_end: z.number().positive().max(LATEST_SECOND + MAX_SEGMENT_SECONDS),
    /** How much of the segment before is heard again at the start of this one. */
    overlap: z.number().min(0).max(MAX_OVERLAP_SECONDS),
    /** How long the microphone was taken away just before this segment. */
    gap: z.number().min(0).max(24 * 60 * 60),
  })
  .superRefine((value, context) => {
    if (value.t_end <= value.t_start) context.addIssue({ code: 'custom', path: ['t_end'], message: 'a segment ends after it starts' });
    else if (value.t_end - value.t_start > MAX_SEGMENT_SECONDS) context.addIssue({ code: 'custom', path: ['t_end'], message: 'a segment is at most three minutes' });
  });

/** Stop and save, or the app coming back after it was killed mid-recording (`recovered`). */
const RecordStop = z.object({
  action: z.literal('record_stop'),
  id: z.uuid(),
  duration_seconds: z.number().min(0).max(LATEST_SECOND),
  title: RecordingTitle,
  title_edited: z.boolean(),
  recovered: z.boolean().optional(),
});

/** "Transcribe again": only while the audio is kept. */
const Retranscribe = z.object({ action: z.literal('retranscribe'), id: z.uuid() });

/**
 * A proposal answered (PRD 10.4). Combine: `item_id` is the save the card is on when accepting,
 * and the guide when undoing. Link: `item_id` and `other_id` are the two saves, in either order.
 * "Not now" is not sent here: the app marks the proposal declined itself.
 */
const Relation = z
  .object({
    action: z.literal('relation'),
    op: z.enum(['accept', 'undo']),
    kind: z.enum(RELATION_KINDS),
    item_id: z.uuid(),
    other_id: z.uuid().optional(),
    /**
     * Undo of something added (M14): the pages to take out of the save `item_id`. Each is a save
     * of its own again and the save is written without them. Without it, the whole guide is undone.
     */
    other_ids: z.array(z.uuid()).min(1).max(20).optional(),
  })
  .superRefine((value, context) => {
    if (value.kind === 'linked' && !value.other_id) context.addIssue({ code: 'custom', path: ['other_id'], message: 'a link names both saves' });
    if (value.other_ids === undefined) return;
    if (value.kind !== 'combined' || value.op !== 'undo') context.addIssue({ code: 'custom', path: ['other_ids'], message: 'pages are named only to take them out' });
    if (new Set(value.other_ids).size !== value.other_ids.length) context.addIssue({ code: 'custom', path: ['other_ids'], message: 'a page is named once' });
    if (value.other_ids.includes(value.item_id)) context.addIssue({ code: 'custom', path: ['other_ids'], message: 'a save is not its own page' });
  });

/** The most saves one guide is made from at once: what the photo picker allows. */
export const MAX_COMBINE_ITEMS = 20;
/**
 * Saves the person put together themselves (M13), as opposed to an offer accepted (`relation`).
 *   * No `into`: the saves in `item_ids` become one guide, whose id is `id` (made on the phone,
 *     so sending it twice makes one guide). `note` is the context they share.
 *   * `into` an ordinary save: a new guide, `id`, over that save and `item_ids`.
 *   * `into` a guide: `item_ids` join it and it is written again; `id` is not used.
 *   * `into` a recording (M14): it stays a recording. `item_ids` are listed as what was added to
 *     it, each with the second of the recording it was attached at (`at_seconds`, null for one
 *     added afterwards), and it is written again with them; `id` is not used.
 */
const Combine = z
  .object({
    action: z.literal('combine'),
    id: z.uuid(),
    item_ids: z.array(z.uuid()).min(1).max(MAX_COMBINE_ITEMS),
    into: z.uuid().optional(),
    note: z.string().max(MAX_CONTEXT_NOTE_CHARS).optional(),
    /** For each of `item_ids`, in order: the second on the recording's clock it was attached at, or null. */
    at_seconds: z.array(z.number().min(0).max(LATEST_SECOND).nullable()).max(MAX_COMBINE_ITEMS).optional(),
  })
  .superRefine((value, context) => {
    if (value.at_seconds !== undefined && (value.into === undefined || value.at_seconds.length !== value.item_ids.length)) context.addIssue({ code: 'custom', path: ['at_seconds'], message: 'one second for each save added to a recording' });
    if (new Set(value.item_ids).size !== value.item_ids.length) context.addIssue({ code: 'custom', path: ['item_ids'], message: 'a save is named once' });
    if (value.item_ids.includes(value.id)) context.addIssue({ code: 'custom', path: ['id'], message: 'a guide is not its own source' });
    if (value.into !== undefined && (value.item_ids.includes(value.into) || value.into === value.id)) context.addIssue({ code: 'custom', path: ['into'], message: 'the save added to is not one of the saves added' });
  });

/**
 * Photos saved as one that will not become one after all (M13): the server refused to combine
 * them, so each is a save of its own again, shown in its Areas, with the context they shared
 * above its own note. Only saves that are still hidden and inside no guide are touched, so
 * sending it for photos that were combined after all, or twice, changes nothing.
 */
const Apart = z
  .object({ action: z.literal('apart'), item_ids: z.array(z.uuid()).min(1).max(MAX_COMBINE_ITEMS), note: z.string().max(MAX_CONTEXT_NOTE_CHARS).optional() })
  .superRefine((value, context) => {
    if (new Set(value.item_ids).size !== value.item_ids.length) context.addIssue({ code: 'custom', path: ['item_ids'], message: 'a save is named once' });
  });

/**
 * The person moved a save that was already filed (M13). `was_area_ids` is where it was: a
 * reminder added from the save that only had those Areas takes the save's new ones, and a
 * reminder still only suggested is dropped and made again.
 */
const Moved = z.object({ action: z.literal('moved'), id: z.uuid(), was_area_ids: z.array(z.uuid()).max(20) });

/** A new fact or goal (PRD 11). The id is made on the phone; Scribe picks the emoji unless one is sent. */
const Memory = z.object({
  action: z.literal('memory'),
  kind: z.enum(['fact', 'goal']),
  id: z.uuid(),
  text: z.string().trim().min(1).max(FACT_MAX),
  emoji: z.string().trim().min(1).max(16).optional(),
  /** A fact the person confirmed after a correction. */
  source: z.literal('correction').optional(),
});

/** A reminder typed by hand: Scribe looks for the goal it helps. */
const TagReminder = z.object({ action: z.literal('tag_reminder'), id: z.uuid() });

export const MAX_CORRECTION_NOTE_CHARS = 500;
/**
 * A correction was just made: is there one fact worth offering to remember? `answer` carries
 * what the person typed under "What was off?"; `area` and `view` name the save that was moved
 * or shown differently. Nothing is saved by this.
 */
const Correction = z
  .object({
    action: z.literal('correction'),
    kind: z.enum(['answer', 'area', 'view']),
    item_id: z.uuid().optional(),
    message_id: z.uuid().optional(),
    note: z.string().trim().min(1).max(MAX_CORRECTION_NOTE_CHARS).optional(),
    /** For an answer: the question it answered, so the note can be read in context. */
    context: z.string().max(1000).optional(),
  })
  .superRefine((value, context) => {
    if (value.kind === 'answer' && !value.note) context.addIssue({ code: 'custom', path: ['note'], message: 'what was off is required' });
    if (value.kind !== 'answer' && !value.item_id) context.addIssue({ code: 'custom', path: ['item_id'], message: 'the save is required' });
  });

// ------------------------------------------------------------------ a reminder said out loud (M18)

/** The most words one spoken request may carry: a few sentences, never a note. */
export const MAX_SPOKEN_CHARS = 1000;
/**
 * The Reminder tile (M18): what was said (or typed instead), and where the phone is. Every
 * reminder in it is made at once; nothing is saved to the library.
 */
const SpokenReminders = z.object({
  action: z.literal('reminder_spoken'),
  text: z.string().trim().min(1).max(MAX_SPOKEN_CHARS),
  timezone: z.string().min(1).max(64),
});
export type CaptureSpokenReminders = z.infer<typeof SpokenReminders>;
/** One reminder the Reminder tile made, as it was stored: always with a day and a time. */
export type SpokenReminder = { id: string; title: string; due_date: string; due_time: string; repeat_rule: string | null };
/** `found: false`: nothing in what was said asks for a reminder, and nothing was made. */
export type SpokenRemindersResponse = { found: boolean; reminders: SpokenReminder[] };

/** Undo on Ask's Edited card (M18): the save gets back the words it had before that edit. */
const RevisionUndo = z.object({ action: z.literal('revision_undo'), revision_id: z.uuid() });

export const CaptureRequest = z.union([Create, Uploaded, Retry, Warm, Rewrite, Edit, RewriteOriginal, Cover, Refile, ShareSettle, ShareCancel, RecordStart, RecordSegment, RecordStop, Retranscribe, Relation, Memory, TagReminder, Correction, Combine, Moved, Apart, SpokenReminders, RevisionUndo]);
export type CaptureRelation = z.infer<typeof Relation>;
export type CaptureMemory = z.infer<typeof Memory>;
export type CaptureCorrection = z.infer<typeof Correction>;
export type CaptureCombine = z.infer<typeof Combine>;
export type CaptureMoved = z.infer<typeof Moved>;
export type CaptureApart = z.infer<typeof Apart>;
export type CaptureRequest = z.infer<typeof CaptureRequest>;
export type CaptureRecordStart = z.infer<typeof RecordStart>;
export type CaptureRecordSegment = z.infer<typeof RecordSegment>;
export type CaptureRecordStop = z.infer<typeof RecordStop>;
export type CaptureCreate = z.infer<typeof Create>;
export type CaptureShareSettle = z.infer<typeof ShareSettle>;
export type CaptureShareCancel = z.infer<typeof ShareCancel>;

/** A suggested reminder as the card shows it. `repeat_rule` (M18): its stored rule, as `reminders.repeat_rule`. */
export type CaptureReminder = { id: string; title: string; due_date: string | null; due_time: string | null; repeat_rule?: string | null };

export type CaptureResponse = {
  /** For a link: what its address turned out to be. */
  type?: 'reel' | 'video' | 'article' | 'chat';
  id: string;
  status: 'queued' | 'failed';
  /** Where the save was filed. Empty when Scribe was unsure. */
  area_ids: string[];
  triage: TriageResult | null;
  reminder: CaptureReminder | null;
  duplicate?: true;
  /**
   * For the share card's picture (M15): where to PUT the file, relative to the project's address.
   * Good for that one file, once, for two hours. Absent once the file is in storage.
   */
  upload_path?: string;
  /** For the share card's picture sent again: the file is in storage already, so say `uploaded`. */
  uploaded?: true;
};

export type RecordStartResponse = { id: string; status: 'recording'; duplicate?: true };
/** `limit` once the day has its eight hours of recording: the phone stops the recording. */
export type RecordSegmentResponse = { id: string; ord: number; status: 'queued' | 'failed'; duplicate?: true; limit?: true };
export type RetranscribeResponse = { id: string; status: 'transcribing' };
export type ShareSettleResponse = { id: string; area_ids: string[] };
/** `rewriting`: the note is stored and the save is being written again. `saved`: stored for a save still being read, which reads it then. */
export type RewriteResponse = { id: string; status: 'rewriting' | 'saved' };
/** `saved`: the words are stored and being chunked again. `unchanged`: the edit changed nothing. */
export type EditResponse = { id: string; status: 'saved' | 'unchanged' };
export type CoverResponse = { area_id: string; status: 'painting' };
export type RelationResponse =
  | { kind: 'combined'; status: 'combining'; guide_id: string }
  | { kind: 'linked'; status: 'linked' }
  | { kind: 'combined' | 'linked'; status: 'undone' };
/**
 * `combining`: a guide was started, and `id` is the guide. `single`: only one of the saves named
 * is there, so it stays a save of its own, and `id` is that save. `added`: the saves joined the
 * guide named in `into`. Shaped like a capture's answer, so the review card can show it.
 */
export type CombineResponse = CaptureResponse & {
  combined: 'combining' | 'single' | 'added';
  guide_id: string | null;
  /** Which of the saves named are pages now (M14). The save that was added to is not among them. */
  added_ids?: string[];
  /**
   * Which of the saves named this request gave back as saves of their own: one that is not there to
   * be read yet. A refusal carries this too. One that could not be read was shown again when its
   * read failed, so it is not here: what was left out is what was named and is not in `added_ids`.
   */
  released_ids?: string[];
};
/** The photos that are saves of their own again. One that was combined after all, or was never hidden, is not among them. */
export type ApartResponse = { released: string[] };
/** `suggestion`: what became of a reminder that was still only suggested. `followed`: how many added reminders took the save's new Areas. */
export type MovedResponse = { id: string; followed: number; suggestion: 'none' | 'kept' | 'replaced' | 'dropped'; reminder: CaptureReminder | null };
export type MemoryResponse = { id: string; emoji: string; text: string };
export type TagReminderResponse = { id: string; goal_id: string | null };
export type CorrectionResponse = { offer: FactOffer | null };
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
