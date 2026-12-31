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
   * The things among these that are files still being made ready on the phone (converted, sized):
   * not in the outbox yet, so not on their way either. Written down with the request, because a
   * file the app did not live to finish never reaches the outbox, and must not be taken for sent.
   */
  preparing?: string[];
  /**
   * When the save first answered that it is being written (`busy`). It is asked again for
   * `ADD_BUSY_MAX_MS` from then; after that the things are given back and the person is told.
   */
  busySince?: string;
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

/**
 * A voice note recorded from "Add to this save": its request, made the moment recording starts.
 * It is held for as long as the phone keeps the recording's journal (`addHeld`), so it goes when
 * the note has been sent in full, whether the app lived to Stop or picked the note up after a kill.
 */
export function joinAdd(input: { id: string; recordingId: string; into: string; capturedAt: string }): Add {
  return { id: input.id, into: input.into, itemIds: [input.recordingId], capturedAt: input.capturedAt };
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

/**
 * How long a save that answers `busy` is asked again. A save being written is busy for as long
 * as the worker waits for what it is made of (three minutes, and a quarter of an hour more for a
 * new save whose second source is still being read) and then writes it; this is well past that.
 */
export const ADD_BUSY_MAX_MS = 45 * 60_000;

/** The same requests, with the one that was just told `busy` marked with when it first was. */
export function markBusy(list: readonly Add[], id: string, now: string): Add[] {
  return list.map((add) => (add.id === id && !add.busySince ? { ...add, busySince: now } : add));
}

/** True when a save has answered `busy` for so long that asking again is no use: the things are given back instead. */
export function busyOver(add: Pick<Add, 'busySince'>, nowMs: number): boolean {
  return add.busySince !== undefined && nowMs - Date.parse(add.busySince) > ADD_BUSY_MAX_MS;
}

/**
 * Of the requests that can be asked now, the ones to ask: one for each save, in the order they
 * were made, and none for a save that is being asked right now. Two requests about one save sent
 * together would each find the save as it was before the other.
 */
export function oneAtATime(due: readonly Add[], asking: ReadonlySet<string>): Add[] {
  const taken = new Set(asking);
  return due.filter((add) => {
    if (taken.has(add.into)) return false;
    taken.add(add.into);
    return true;
  });
}

/** The same requests, with a file that has reached the outbox no longer holding its request up. */
export function withoutPrepared(list: readonly Add[], itemId: string): Add[] {
  return list.map((add) => {
    if (!add.preparing?.includes(itemId)) return add;
    const { preparing, ...rest } = add;
    const left = preparing.filter((id) => id !== itemId);
    return left.length > 0 ? { ...rest, preparing: left } : rest;
  });
}

/**
 * The requests as they stand when the app starts again. Nothing is being made ready any more: a
 * file that was, and is not in the outbox (`known`), was lost with the app. It is taken out of
 * its request, so it is not asked for and not counted as added.
 */
export function neverPrepared(list: readonly Add[], known: readonly string[]): Add[] {
  let next: Add[] = [...list];
  for (const add of list) {
    for (const id of add.preparing ?? []) next = known.includes(id) ? withoutPrepared(next, id) : withoutPrepared(withoutItem(next, id), id);
  }
  return next;
}

/**
 * What the server did with a request it answered: the things it added, and how many it left out
 * (each of those is a save of its own). `single` means the save stayed as it was and nothing
 * was added. The count the person is told comes from here, never from what was asked for.
 *
 * Left out is what was asked for and is not named as added. It is not the count of
 * `released_ids`: those are only what this request gave back, and a thing that could not be read
 * was shown again when its read failed, before the request got there.
 */
export function addResult(add: Pick<Add, 'itemIds'>, answer: Pick<CombineResponse, 'combined' | 'added_ids' | 'released_ids'>): { added: string[]; left: number } {
  const named = answer.added_ids !== undefined;
  const added = answer.combined === 'single' ? [] : (answer.added_ids ?? add.itemIds).filter((id) => add.itemIds.includes(id));
  // A server from before the review names nothing: what it gave back is all there is to go by.
  return { added, left: named ? add.itemIds.length - added.length : (answer.released_ids?.length ?? 0) };
}

/**
 * The things the server took that Scribe has not finished reading. The phone asks as soon as
 * Scribe has a thing, not once it is read, so the answer can name one whose read fails a moment
 * later; it is then left out, and is a save of its own with "Try again". One not in the library
 * yet counts as still being read.
 */
export function unread(added: readonly string[], items: readonly { id: string; status: string }[]): string[] {
  const status = new Map(items.map((item) => [item.id, item.status]));
  return added.filter((id) => status.get(id) !== 'ready' && status.get(id) !== 'failed');
}

/**
 * What was added once every thing the server took has been read: one that could not be read is
 * left out after all. Null while one is still being read, when "Added" would be a guess.
 */
export function afterReading(result: { added: string[]; left: number }, items: readonly { id: string; status: string }[]): { added: string[]; left: number } | null {
  if (unread(result.added, items).length > 0) return null;
  const failed = new Set(items.filter((item) => item.status === 'failed').map((item) => item.id));
  const added = result.added.filter((id) => !failed.has(id));
  return { added, left: result.left + result.added.length - added.length };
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
    const { preparing, ...rest } = add;
    const still = (preparing ?? []).filter((id) => id !== itemId);
    return [{ ...rest, itemIds, ...(add.at ? { at: add.at.filter((_, at) => at !== index) } : {}), ...(still.length > 0 ? { preparing: still } : {}) }];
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
export function addUndo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id' | 'added_ids' | 'released_ids'>): UndoRequest | null {
  const { added } = addResult(add, answer);
  if (!answer.guide_id || added.length === 0) return null;
  if (answer.combined === 'combining') return { action: 'relation', op: 'undo', kind: 'combined', item_id: answer.guide_id };
  // Only what was added: what the server left out is a save of its own already.
  return { action: 'relation', op: 'undo', kind: 'combined', item_id: answer.guide_id, other_ids: added };
}

/** The request as it is kept once Undo was tapped, or null when there is nothing to undo. */
export function asUndo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id' | 'added_ids' | 'released_ids'>): Add | null {
  const undo = addUndo(add, answer);
  return undo ? { id: add.id, into: add.into, itemIds: addResult(add, answer).added, capturedAt: add.capturedAt, undo } : null;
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

/**
 * `count` is how many things the server added. `left`: how many it left out, each a save of its
 * own now. `edited`: the person had rewritten the save's text, so Scribe did not write it again
 * around what was added.
 */
export function addedMessage(input: { count: number; edited: boolean; left?: number }): AddMessage {
  const left = input.left ?? 0;
  if (left > 0) return { text: `Added ${input.count} of ${input.count + left}`, sub: left === 1 ? 'One couldn’t be added. It is its own save' : `${left} couldn’t be added. Each is its own save` };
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
  // It answered that it was being written for longer than any save takes to write.
  if (code === 'busy') return withSub(released > 1 ? 'Couldn’t add those' : 'Couldn’t add that', own ? `Scribe was still writing that save. ${own}` : 'Scribe was still writing that save');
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
    (add.busySince === undefined || (typeof add.busySince === 'string' && Number.isFinite(Date.parse(add.busySince)))) &&
    (add.preparing === undefined || (Array.isArray(add.preparing) && add.preparing.every((id) => typeof id === 'string'))) &&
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
