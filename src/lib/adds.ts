import type { ApartResponse, CombineResponse, RelationResponse } from '@scribe/shared/capture';

import { addDue, addOutcome, addRequest, addsFor, apartOfAdd, asUndo, parseAdds, refuseAdd, withoutItem, type Add } from '@/lib/adds-logic';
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
/** Files still being converted on the phone: not in the outbox yet, so not "sent" either. */
const preparing = new Set<string>();
const inFlight = new Set<string>();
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

async function ask(add: Add) {
  if (inFlight.has(add.id) || !userId) return;
  const owner = userId;
  const known = () => list.some((entry) => entry.id === add.id);
  inFlight.add(add.id);
  try {
    if (add.undo) {
      const sent = await callCapture<RelationResponse>(add.undo);
      if (userId !== owner || !known()) return;
      if (addOutcome(sent) === 'keep') {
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
      if (outcome === 'keep') return askLater(add.id);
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
  }
}

/**
 * A voice note is not in the outbox: it is on its way for as long as the phone still keeps its
 * journal. And a recording that is added to while it is being made has to be known to the server
 * first, or the request would find no save to add to.
 */
function recording(add: Add): boolean {
  const target = journals.get(add.into);
  return (target !== undefined && !target.sync.started) || add.itemIds.some((id) => journals.get(id) !== undefined);
}

export const adds = {
  /** Opens the signed-in person's requests. Call it before the outbox is opened: the outbox sends at once. */
  open(forUser: string, listener: AddEvents) {
    userId = forUser;
    events = listener;
    list = parseAdds(storage.getString(storageKeys.adds(forUser)));
  },

  close() {
    userId = null;
    events = null;
    list = [];
    preparing.clear();
    attempts.clear();
    reasons.clear();
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
  },

  /** The requests still waiting that are about a save: the one added to, or a thing added. */
  find: (id: string): Add[] => addsFor(list, id),

  /** A new request. `converting` are the files among it still being converted: `prepared` says when each is done with. */
  add(add: Add, converting: readonly string[] = []) {
    converting.forEach((id) => preparing.add(id));
    list = [...list, add];
    persist();
  },

  /** A file is in the outbox. It no longer holds its request up. */
  prepared(id: string) {
    preparing.delete(id);
  },

  /** A thing that will never reach the server: it could not be read, or the day's limit refused it. */
  forget(itemId: string) {
    preparing.delete(itemId);
    const before = list;
    list = withoutItem(list, itemId);
    if (list.length !== before.length || list.some((add, index) => add !== before[index])) persist();
  },

  /** Undo on "Added": the things are taken out again, now or as soon as the save can take it. False when there is nothing to undo. */
  undo(add: Add, answer: Pick<CombineResponse, 'combined' | 'guide_id'>): boolean {
    const undo = asUndo(add, answer);
    if (!undo || !userId) return false;
    list = [...list.filter((entry) => entry.id !== undo.id), undo];
    persist();
    void ask(undo);
    return true;
  },

  /** Asks for every request whose things the server has. Called when the outbox changes, on reconnect and on coming to the front. */
  flush() {
    if (!isOnline()) return;
    const entries = outbox.entries();
    for (const add of list) {
      // One the server refused has only its things to give back; any other waits for them to be sent in full.
      if (!add.undo && !add.refused && (add.itemIds.some((id) => preparing.has(id)) || recording(add) || !addDue(add, entries))) continue;
      void ask(add);
    }
  },
};
