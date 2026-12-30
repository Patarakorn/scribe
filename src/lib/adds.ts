import type { ApartResponse, CombineResponse, RelationResponse } from '@scribe/shared/capture';

import { addDue, addHeld, addOutcome, addRequest, addsFor, apartOfAdd, asUndo, busyOver, markBusy, neverPrepared, oneAtATime, parseAdds, refuseAdd, withoutItem, withoutPrepared, type Add } from '@/lib/adds-logic';
import { callCapture } from '@/lib/capture-api';
import { isOnline } from '@/lib/connectivity';
import { outbox } from '@/lib/outbox';
import { retryDelay } from '@/lib/outbox-logic';
import { journals } from '@/lib/recorder/journal';
import { storage, storageKeys } from '@/lib/storage';

// "Add to this save" (M14): the requests still to be sent. Each is kept on the phone until the
// server has answered, so it survives the app being closed and things added with no connection.
// One the server refuses is kept until what was added is a save of its own again. Like the outbox
// it does no drawing: the capture provider listens to it.
//
// After M14's first review: requests about one save are asked one after the other; a save that
// answers `busy` is asked again for a while and no longer (`ADD_BUSY_MAX_MS`), after which the
// things are given back; and which files are still being made ready is written down with the
// request, so one the app did not live to finish is not taken for sent after a restart.

export type AddEvents = {
  /** The server added them: the save is being written again, or a new save is being written from both. */
  onAdded: (add: Add, response: CombineResponse) => void;
  /**
   * The server will not add these. They are saves of their own; `released` is how many of them
   * that was, and `code` is why, when the server said.
   */
  onRefused: (add: Add, code: string | undefined, released: number) => void;
  /** Undo was answered. `ok`: the things are out, each a save of its own. `waited`: the save was being written when Undo was tapped. */
  onUndone: (add: Add, ok: boolean, waited: boolean) => void;
  /** Undo could not happen yet: the save is being written, and it is asked again when that is done. */
  onUndoWaiting: (add: Add) => void;
};

let userId: string | null = null;
let list: Add[] = [];
let events: AddEvents | null = null;
/** False from `open` until the stored requests have been set against the outbox (see `neverPrepared`). */
let restored = false;
/** The requests being asked right now, each with the save it is about. */
const inFlight = new Map<string, string>();
/** Requests that waited because another about the same save was being asked. */
const queued = new Set<string>();
const attempts = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Why the server refused, kept until the things are given back and the person is told. */
const reasons = new Map<string, string | undefined>();

function persist() {
  if (userId) storage.set(storageKeys.adds(userId), JSON.stringify(list));
}

function drop(id: string) {
  list = list.filter((add) => add.id !== id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  attempts.delete(id);
  persist();
}

/** The save is being written, or there was no connection: the same question is asked again later. */
function askLater(id: string) {
  const tried = (attempts.get(id) ?? 0) + 1;
  attempts.set(id, tried);
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => adds.flush(), retryDelay(tried)));
}

/** True when the save has now answered `busy` for longer than any save takes to write. The first `busy` is written down. */
function stillBusy(id: string, sent: { ok: boolean; status?: number | null; code?: string }): boolean {
  if (sent.ok || sent.status !== 409 || sent.code !== 'busy') return false;
  list = markBusy(list, id, new Date().toISOString());
  persist();
  const now = list.find((entry) => entry.id === id);
  return now ? busyOver(now, Date.now()) : false;
}

async function ask(add: Add) {
  if (inFlight.has(add.id) || !userId) return;
  const owner = userId;
  const known = () => list.some((entry) => entry.id === add.id);
  inFlight.set(add.id, add.into);
  try {
    if (add.undo) {
      const sent = await callCapture<RelationResponse>(add.undo);
      if (userId !== owner || !known()) return;
      if (addOutcome(sent) === 'keep') {
        if (stillBusy(add.id, sent)) {
          // The save never stopped being written: Undo cannot happen, and the person is told so.
          drop(add.id);
          events?.onUndone(add, false, true);
          return;
        }
        // Said once: the first time the save turns out to be busy.
        if (!attempts.has(add.id) && !sent.ok && sent.status === 409) events?.onUndoWaiting(add);
        return askLater(add.id);
      }
      const waited = attempts.has(add.id);
      drop(add.id);
      events?.onUndone(add, sent.ok, waited);
      return;
    }
    if (!add.refused) {
      const sent = await callCapture<CombineResponse>(addRequest(add));
      if (userId !== owner || !known()) return;
      const outcome = addOutcome(sent);
      // Busy is asked again, but not for ever: past its time the things are given back, as for any refusal.
      if (outcome === 'keep' && !stillBusy(add.id, sent)) return askLater(add.id);
      if (sent.ok) {
        drop(add.id);
        events?.onAdded(add, sent.data);
        return;
      }
      // Refused. What was added was made hidden, as part of a save it will not join: the request
      // is kept, marked, until the server has made each a save of its own.
      reasons.set(add.id, sent.code);
      list = refuseAdd(list, add.id);
      persist();
    }
    const sent = await callCapture<ApartResponse>(apartOfAdd(add));
    if (userId !== owner || !known()) return;
    if (addOutcome(sent) === 'keep') return askLater(add.id);
    const code = reasons.get(add.id);
    reasons.delete(add.id);
    drop(add.id);
    events?.onRefused(add, code, sent.ok ? sent.data.released.length : 0);
  } finally {
    inFlight.delete(add.id);
    // Another request about the same save waited for this answer: it is asked now.
    // Only that one, and only once: a request that is waiting to be asked again keeps to its own clock.
    const next = userId === owner ? list.find((entry) => entry.into === add.into && queued.has(entry.id)) : undefined;
    if (next) {
      queued.delete(next.id);
      void ask(next);
    }
  }
}

export const adds = {
  /** Opens the signed-in person's requests. Call it before the outbox is opened: the outbox sends at once. */
  open(forUser: string, listener: AddEvents) {
    userId = forUser;
    events = listener;
    list = parseAdds(storage.getString(storageKeys.adds(forUser)));
    restored = false;
  },

  close() {
    userId = null;
    events = null;
    list = [];
    queued.clear();
    attempts.clear();
    reasons.clear();
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
  },

  /** The requests still waiting that are about a save: the one added to, or a thing added. */
  find: (id: string): Add[] => addsFor(list, id),

  /** A new request. `converting` are the files among it still being converted: `prepared` says when each is done with. */
  add(add: Add, converting: readonly string[] = []) {
    list = [...list, converting.length > 0 ? { ...add, preparing: [...converting] } : add];
    persist();
  },

  /** A file is in the outbox. It no longer holds its request up. */
  prepared(id: string) {
    const before = list;
    list = withoutPrepared(list, id);
    if (list.some((add, index) => add !== before[index])) persist();
  },

  /** A thing that will never reach the server: it could not be read, or the day's limit refused it. */
  forget(itemId: string) {
    const before = list;
    list = withoutItem(list, itemId);
    if (list.length !== before.length || list.some((add, index) => add !== before[index])) persist();
  },

  /** Undo on "Added": the things are taken out again, now or as soon as the save can take it. False when there is nothing to undo. */
  undo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id' | 'added_ids' | 'released_ids'>): boolean {
    const undo = asUndo(add, answer);
    if (!undo || !userId) return false;
    list = [...list.filter((entry) => entry.id !== undo.id), undo];
    persist();
    void ask(undo);
    return true;
  },

  /** Asks for every request whose things the server has. Called when the outbox changes, on reconnect and on coming to the front. */
  flush() {
    const entries = outbox.entries();
    if (!restored) {
      // The first look after the app started: no file is being made ready any more. One that was,
      // and never reached the outbox, was lost with the app, and is not asked for.
      restored = true;
      const before = list;
      list = neverPrepared(list, entries.map((entry) => entry.id));
      if (list.length !== before.length || list.some((add, index) => add !== before[index])) persist();
    }
    if (!isOnline()) return;
    // One the server refused has only its things to give back; any other waits for them to be sent in full.
    const due = list.filter((add) => !inFlight.has(add.id) && (add.undo || add.refused || !((add.preparing?.length ?? 0) > 0 || addHeld(add, journals.all()) || !addDue(add, entries))));
    const now = oneAtATime(due, new Set(inFlight.values()));
    for (const add of due) if (!now.includes(add)) queued.add(add.id);
    for (const add of now) void ask(add);
  },
};
