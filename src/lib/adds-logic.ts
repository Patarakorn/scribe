// "Add to this save" (M14). What is added is sent as its own capture, as everything is, saying
// which save it joins so it never shows as a save of its own on the way. Once the server has it
// in full the phone asks for it to be added. That request is kept on the phone until it has been
// answered, so it survives the app being closed and things added with no connection. When the
// server will never add them, the request is kept a little longer: until what was added is a save
// of its own again. No React and nothing native here.
import { MAX_GUIDE_PAGES } from '@scribe/shared/mixed';
import type { CaptureRequest, CombineResponse } from '@scribe/shared/capture';

export type Add = {
  /** The id of the request, made on the phone: the id of the new save when adding makes one. Asking twice adds once. */
  id: string;
  /** The save that is added to. */
  into: string;
  /** What is added, in the order it was picked. */
  itemIds: string[];
  capturedAt: string;
  /** For something attached while recording: the second of the recording each thing belongs at, or null. */
  at?: (number | null)[];
  /** Attached while recording: the recorder already shows it, so nothing is said when it lands. */
  quiet?: true;
  /**
   * The server will not add these. The request is kept until it has been asked to make them
   * saves of their own again (`apart`), so nothing stays hidden.
   */
  refused?: true;
  /**
   * Undo was tapped: this is what takes the things out again. Kept like the request was, because
   * a save that is being written right now cannot take it yet (`busy`).
   */
  undo?: UndoRequest;
};

type UndoRequest = Extract<CaptureRequest, { action: 'relation' }>;

type Sent = { id: string; created: boolean; uploaded: boolean; confirmed: boolean };

/**
 * True once nothing added is still on its way: each is created, uploaded, and the server has been
 * told its file is there. One that has left the outbox was sent in full, or refused for good:
 * either way there is nothing left to wait for, and the server adds what it has.
 */
export function addDue(add: Add, entries: readonly Sent[]): boolean {
  return !entries.some((entry) => add.itemIds.includes(entry.id) && !(entry.created && entry.uploaded && entry.confirmed));
}

/**
 * True while the request has to wait for a recording the phone still keeps a journal of. A voice
 * note that is being added is on its way for as long as its journal is kept. And a recording
 * that is attached to while it is being made has to be known to the server first, or the
 * request would find no save to add to; once it is known, the request goes at once and does not
 * wait for Stop.
 */
export function addHeld(add: Pick<Add, 'into' | 'itemIds'>, journals: readonly { id: string; sync: { started: boolean } }[]): boolean {
  return journals.some((journal) => (journal.id === add.into && !journal.sync.started) || add.itemIds.includes(journal.id));
}

/** Things attached to a recording while it is being made: they join it at that second, and nothing is said when they land. */
export function attachAdd(input: { id: string; recordingId: string; itemIds: string[]; t: number; capturedAt: string }): Add {
  return { id: input.id, into: input.recordingId, itemIds: input.itemIds, capturedAt: input.capturedAt, at: input.itemIds.map(() => input.t), quiet: true };
}

export function addRequest(add: Add): Extract<CaptureRequest, { action: 'combine' }> {
  return { action: 'combine', id: add.id, item_ids: add.itemIds, into: add.into, ...(add.at ? { at_seconds: add.at } : {}) };
}

/**
 * What the answer means for the request kept on the phone. `done`: it was added. `keep`: there
 * was no connection, or the save is being written right now (`busy`): the phone asks again, and
 * says nothing. `drop`: the server will never add these, so asking again is no use.
 */
export function addOutcome(sent: { ok: boolean; status?: number | null; code?: string }): 'done' | 'drop' | 'keep' {
  if (sent.ok) return 'done';
  const status = sent.status ?? null;
  if (status === null || status === 401 || status === 408 || status === 425 || status === 429 || status >= 500) return 'keep';
  if (status === 409 && sent.code === 'busy') return 'keep';
  return 'drop';
}

/** The requests still waiting that are about a save: the one added to, or a thing added. */
export function addsFor(list: readonly Add[], id: string): Add[] {
  return list.filter((add) => add.into === id || add.itemIds.includes(id));
}

/** The same requests, with the one the server refused marked so. */
export function refuseAdd(list: readonly Add[], id: string): Add[] {
  return list.map((add) => (add.id === id ? { ...add, refused: true as const } : add));
}

/**
 * The same requests without a thing that will never reach the server (it could not be read, or
 * the day's limit refused it). A request left with nothing to add is gone.
 */
export function withoutItem(list: readonly Add[], itemId: string): Add[] {
  return list.flatMap((add) => {
    const index = add.itemIds.indexOf(itemId);
    if (index < 0) return [add];
    const itemIds = add.itemIds.filter((id) => id !== itemId);
    if (itemIds.length === 0) return [];
    return [{ ...add, itemIds, ...(add.at ? { at: add.at.filter((_, at) => at !== index) } : {}) }];
  });
}

/** What is sent for a request the server refused: what was added becomes saves of their own. */
export function apartOfAdd(add: Add): Extract<CaptureRequest, { action: 'apart' }> {
  return { action: 'apart', item_ids: add.itemIds };
}

/**
 * What Undo on "Added" sends. Adding to a photo, a PDF, a note or a link made a new save: that
 * save is undone whole. Adding to a save that already had pages, or to a recording, takes those
 * pages out again. Either way what was added is kept, as a save of its own.
 */
export function addUndo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id'>): UndoRequest | null {
  if (!answer.guide_id || answer.combined === 'single') return null;
  if (answer.combined === 'combining') return { action: 'relation', op: 'undo', kind: 'combined', item_id: answer.guide_id };
  return { action: 'relation', op: 'undo', kind: 'combined', item_id: answer.guide_id, other_ids: add.itemIds };
}

/** The request as it is kept once Undo was tapped, or null when there is nothing to undo. */
export function asUndo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id'>): Add | null {
  const undo = addUndo(add, answer);
  return undo ? { id: add.id, into: add.into, itemIds: add.itemIds, capturedAt: add.capturedAt, undo } : null;
}

export type AddMessage = { text: string; sub?: string };

/** Between Add and the server's answer: the thing is on its way. */
export function addingMessage(): AddMessage {
  return { text: 'Adding to this save' };
}

/** Undo on a save that is being written right now: it happens when the writing is done. */
export function undoWaitingMessage(): AddMessage {
  return { text: 'Will undo', sub: 'When Scribe has finished writing this save' };
}

/** Undo done: what was added is a save of its own, as it would have been without "Add to this save". */
export function undoneMessage(count: number): AddMessage {
  return { text: 'Taken out', sub: count === 1 ? 'It is its own save' : 'Each is its own save' };
}

/** `edited`: the person had rewritten the save's text, so Scribe did not write it again around what was added. */
export function addedMessage(input: { count: number; edited: boolean }): AddMessage {
  if (input.edited) return { text: input.count === 1 ? 'Added as a page' : `Added as ${input.count} pages`, sub: 'Your edited text was kept' };
  return { text: input.count === 1 ? 'Added' : `Added ${input.count}` };
}

/** With no connection: what was added is kept on the phone, and joins the save later. */
export function waitingAddMessage(): AddMessage {
  return { text: 'Saved on this iPhone', sub: 'It will be added when you are back online' };
}

/** What the person is told when the server would not add. `released` is how many things are saves of their own now. */
export function refusedAddMessage(code: string | undefined, released: number): AddMessage {
  const own = released <= 0 ? undefined : released === 1 ? 'What you added is its own save' : 'Each is its own save';
  const withSub = (text: string, sub = own): AddMessage => (sub ? { text, sub } : { text });
  if (code === 'full') return withSub('This save is full', own ? `A save holds ${MAX_GUIDE_PAGES} pages. ${own}` : `A save holds ${MAX_GUIDE_PAGES} pages`);
  if (code === 'not found') return withSub('That save was deleted');
  return withSub(released > 1 ? 'Couldn’t add those' : 'Couldn’t add that');
}

/**
 * What was attached while recording and not taken (the recording was not kept, or is full).
 * Null when nothing of it reached Scribe: there is then nothing that became a save.
 */
export function refusedAttachMessage(released: number): AddMessage | null {
  if (released <= 0) return null;
  return released > 1 ? { text: 'Couldn’t attach those', sub: 'Each is its own save' } : { text: 'Couldn’t attach that', sub: 'It is its own save' };
}

/** The writing of the new save failed: what was added and the save added to are both as they were. */
export function failedAddMessage(count: number): AddMessage {
  return { text: count > 1 ? 'Couldn’t add those' : 'Couldn’t add that', sub: count > 1 ? 'Each is its own save' : 'What you added is its own save' };
}

const isAdd = (value: unknown): value is Add => {
  if (typeof value !== 'object' || value === null) return false;
  const add = value as Record<string, unknown>;
  const ids = add.itemIds;
  return (
    typeof add.id === 'string' &&
    typeof add.into === 'string' &&
    typeof add.capturedAt === 'string' &&
    (add.refused === undefined || add.refused === true) &&
    (add.quiet === undefined || add.quiet === true) &&
    (add.undo === undefined || (typeof add.undo === 'object' && add.undo !== null && (add.undo as { action?: unknown }).action === 'relation')) &&
    Array.isArray(ids) &&
    ids.length > 0 &&
    ids.every((id) => typeof id === 'string') &&
    (add.at === undefined || (Array.isArray(add.at) && add.at.length === ids.length && add.at.every((at) => at === null || (typeof at === 'number' && at >= 0))))
  );
};

/** Reads the stored requests. Anything it cannot understand is left out. */
export function parseAdds(stored: string | null | undefined): Add[] {
  if (!stored) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed) ? parsed.filter(isAdd) : [];
  } catch {
    return [];
  }
}
