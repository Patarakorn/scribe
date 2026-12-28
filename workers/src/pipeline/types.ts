// What the pipeline needs from the outside world, as small interfaces: a database, a model
// and a clock. The deployed function gets the real ones; tests and local runs swap them.
import type { ItemType } from '@scribe/shared/items';
import type { Link, ResolvedLink } from '@scribe/shared/links';
import type { PromptGoal } from '@scribe/shared/prompts';
import type { AreaRef } from '@scribe/shared/triage';

export type Row = Record<string, unknown>;
/** Every condition must hold. A list means "any of these"; null means "is null". */
export type Filter = Record<string, string | number | boolean | null | readonly string[]>;

export type Db = {
  select<T = Row>(table: string, filter: Filter, options?: { columns?: string; limit?: number }): Promise<T[]>;
  /** With onConflict (the columns that identify a row), rows that already exist are skipped. */
  insert(table: string, rows: Row | Row[], options?: { onConflict?: string }): Promise<void>;
  /** Returns how many rows changed. */
  update(table: string, filter: Filter, patch: Row): Promise<number>;
  remove(table: string, filter: Filter): Promise<void>;
  download(bucket: string, path: string): Promise<Uint8Array>;
  upload(bucket: string, path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Calls a database function and returns what it returned. */
  rpc<T = unknown>(name: string, args: Row): Promise<T>;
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
};

export type UnderstandCall = {
  type: ItemType;
  rawText: string;
  contextNote: string | null;
  areas: readonly AreaRef[];
  goals: readonly PromptGoal[];
  today: string;
  hasTurns: boolean;
  /** True when the text has timed lines (a transcript). */
  timed?: boolean;
  durationSeconds?: number | null;
  width: number | null;
  height: number | null;
};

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
  /** Paints `count` wide JPEG pictures from one prompt. */
  paint(input: { prompt: string; count: number }): Promise<{ images: Uint8Array[]; usage: Usage }>;
};

/** A job at the link reader that is still running, and when to ask about it again. Only ids and counts: it is checkpointed. */
export type LinkPending = { kind: 'transcript' | 'extract'; job_id: string; polls: number; wait_seconds: number };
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
