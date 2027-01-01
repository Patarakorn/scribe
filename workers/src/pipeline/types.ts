// What the pipeline needs from the outside world, as small interfaces: a database, a model
// and a clock. The deployed function gets the real ones; tests and local runs swap them.
import type { AreaSummaryInput } from '@scribe/shared/area-summary';
import type { ItemType } from '@scribe/shared/items';
import type { Link, ResolvedLink } from '@scribe/shared/links';
import type { AttachedInput } from '@scribe/shared/mixed';
import type { KnownPlace } from '@scribe/shared/places';
import type { GoalMatchInput, PromptGoal, RelateInput } from '@scribe/shared/prompts';
import type { SlideMatchInput } from '@scribe/shared/slides';
import type { AreaRef } from '@scribe/shared/triage';

import type { PdfReader } from '../pdf/pages';
import type { PushSender } from '../push';

export type Row = Record<string, unknown>;

export type { PushSender };
/** Every condition must hold. A list means "any of these"; null means "is null"; { not: null } means "has a value"; { lt } means "before" and { gt } "after" (a row with no value never matches either). */
export type Filter = Record<string, string | number | boolean | null | readonly string[] | { lt: string } | { gt: string } | { not: null }>;

export type Db = {
  /** `order`: one column, ascending. Without it the order is the store's own, which is no order to page by. */
  select<T = Row>(table: string, filter: Filter, options?: { columns?: string; limit?: number; order?: string }): Promise<T[]>;
  /** With onConflict (the columns that identify a row), rows that already exist are skipped. */
  insert(table: string, rows: Row | Row[], options?: { onConflict?: string }): Promise<void>;
  /** Returns how many rows changed. */
  update(table: string, filter: Filter, patch: Row): Promise<number>;
  remove(table: string, filter: Filter): Promise<void>;
  download(bucket: string, path: string): Promise<Uint8Array>;
  upload(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Deletes files for good. A path that is already gone is not an error. */
  discard(bucket: string, paths: readonly string[]): Promise<void>;
  /** Calls a database function and returns what it returned. */
  rpc<T = unknown>(name: string, args: Row): Promise<T>;
  /**
   * What is directly under a folder of a bucket ('' for the bucket's top). `folder` is true for a
   * sub-folder. `created_at` is when a file was stored, where the store says.
   */
  list(bucket: string, prefix: string): Promise<{ name: string; folder: boolean; created_at?: string }[]>;
  /** Deletes a person's account, and with it every row of theirs. Someone already gone is not an error. */
  removeUser(userId: string): Promise<void>;
};

export type Usage = { model: string; input_tokens: number; output_tokens: number };

export type ReadInput = {
  kind: 'image' | 'pdf';
  bytes: Uint8Array;
  name: string | null;
  type: ItemType;
  width: number | null;
  height: number | null;
  /** 1 for the first try of this save, 2 after one Retry, and so on. */
  attempt: number;
  /** A PDF of slides: the words the file itself holds on each page. Only the stand-in reads from them. */
  pages?: readonly string[];
};

export type UnderstandCall = {
  type: ItemType;
  rawText: string;
  contextNote: string | null;
  /** The names of the Areas the person moved the save to, away from where Scribe first filed it (M13). */
  filed?: readonly string[];
  areas: readonly AreaRef[];
  goals: readonly PromptGoal[];
  today: string;
  hasTurns: boolean;
  /** True when the text has timed lines (a transcript). */
  timed?: boolean;
  durationSeconds?: number | null;
  width: number | null;
  height: number | null;
  /** A recording: the title from the recorder and the notes typed while it ran. */
  title?: string | null;
  notes?: readonly { t: number; text: string }[];
  /** A long recording: `rawText` is its chapters, already written, not the words themselves. */
  digest?: boolean;
  /** What the person told Scribe about themselves. */
  facts?: readonly string[];
  /** A combined guide: how many saves `rawText` is made of. */
  combined?: number;
  /** A recording: what the person added to it (M14), each with the second it was attached at. */
  attached?: readonly AttachedInput[];
  /** AI chats the person linked to this save. */
  linkedChats?: readonly { title: string | null; text: string; date?: string | null }[];
  /** A PDF whose pages are slides: how many a deck would show. */
  deckPages?: number | null;
  /** The places the person already has, in the order the model is shown them (p1, p2). */
  places?: readonly KnownPlace[];
  /** The titles of the person's open and suggested reminders, newest first (M18): none is suggested again. */
  reminders?: readonly string[];
  /** The language chosen in Profile (M17). */
  language?: string;
};

/** One batch of a deck's slides: the words the file holds on each and its picture, as a JPEG. */
export type DeckNotesCall = {
  title: string | null;
  pageCount: number;
  pages: readonly { n: number; text: string; image: Uint8Array | null }[];
  language?: string;
};

export type TranscribeCall = {
  bytes: Uint8Array;
  /** The file's name, with its extension. */
  name: string;
  /** The last sentence of the segment before, or null for the first one. */
  prompt: string | null;
  ord: number;
  /** How much of the segment before is heard again at the start of this one, in seconds. */
  overlap: number;
};

export type TriageCall = { type: ItemType; text: string; areas: readonly AreaRef[]; goals: readonly PromptGoal[]; today: string; language?: string };
export type ChapterCall = { text: string; title: string | null; part: number; parts: number; max: number; language?: string };

export type CoverPickCall = { name: string; emoji: string; titles: readonly string[] };

export type Ai = {
  /** Vision on an image, or file input for a PDF. Returns the text read from it. */
  read(input: ReadInput): Promise<{ text: string; usage: Usage }>;
  /** A stand-in may fail a text save on purpose; the real model has nothing to do here. */
  checkText?(input: { type: ItemType; text: string; attempt: number }): void;
  understand(input: UnderstandCall): Promise<{ raw: unknown; usage: Usage }>;
  embed(texts: string[]): Promise<{ vectors: number[][]; usage: Usage }>;
  /** Chooses what an Area's cover should show. The answer is checked by normalizeCoverPick. */
  pickCover(input: CoverPickCall): Promise<{ raw: unknown; usage: Usage }>;
  /** Speech to text for one segment of a recording. Silence is an empty text. */
  transcribe(input: TranscribeCall): Promise<{ text: string; usage: Usage }>;
  /** Where a recording belongs, from its title and first words. The answer is checked by normalizeTriage. */
  triage(input: TriageCall): Promise<{ raw: unknown; usage: Usage }>;
  /** Chapters for one part of a long transcript. The answer is checked by readChapters. */
  chapter(input: ChapterCall): Promise<{ raw: unknown; usage: Usage }>;
  /** Should a save be combined with or linked to the saves nearest to it? The answer is checked by normalizeRelate. */
  relate(input: RelateInput): Promise<{ raw: unknown; usage: Usage }>;
  /** Which earlier saves and reminders a new goal is about. The answer is checked by normalizeGoalMatch. */
  matchGoal(input: GoalMatchInput): Promise<{ raw: unknown; usage: Usage }>;
  /** Notes for one batch of a deck's slides. The answer is checked by normalizeDeckNotes. */
  deckNotes(input: DeckNotesCall): Promise<{ raw: unknown; usage: Usage }>;
  /**
   * Which slide of an attached deck was up when in a recording (M14). The answer is checked by
   * normalizeSlideSpans. Optional: without it a lecture's slides are listed with no times.
   */
  matchSlides?(input: SlideMatchInput): Promise<{ raw: unknown; usage: Usage }>;
  /** What an Area holds, written again after a save lands in it (M13). The answer is checked by normalizeAreaSummary. */
  summarizeArea(input: AreaSummaryInput): Promise<{ raw: unknown; usage: Usage }>;
  /** Paints `count` wide JPEG pictures from one prompt. */
  paint(input: { prompt: string; count: number }): Promise<{ images: Uint8Array[]; usage: Usage }>;
};

/** A job at the link reader that is still running, and when to ask about it again. Only ids and counts: it is checkpointed. */
export type LinkPending = { kind: 'transcript' | 'extract' | 'segments'; job_id: string; polls: number; wait_seconds: number };
/** What reading a link has produced so far. `media.credits` is what this one call cost. */
export type LinkStep = { status: 'done'; media: ResolvedLink } | { status: 'waiting'; media: ResolvedLink; pending: LinkPending };

/** Reads links: videos through the transcript service, pages through a guarded fetch (PRD 3.6). */
export type MediaResolver = {
  read(link: Link): Promise<LinkStep>;
  /** Asks again about a job `read` or an earlier `resume` left running. `known` is everything read so far. */
  resume(link: Link, pending: LinkPending, known: ResolvedLink): Promise<LinkStep>;
  /** A thumbnail, fetched through the same guard as a page. Null when there is none to be had. */
  picture(url: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
};

export type PipelineDeps = {
  db: Db;
  ai: Ai;
  links: MediaResolver;
  /** Counts and draws a PDF's pages. Without one a PDF is read as text only and never becomes a deck. */
  pdf?: PdfReader;
  /** Sends alerts to phones. Without one no alert is sent (the local worker, a build with no push). */
  push?: PushSender;
  /** ISO time. */
  now: () => string;
};

/** A failure that trying again cannot fix. Its message is shown to the person, so it is written for them. */
export class PermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentError';
  }
}
