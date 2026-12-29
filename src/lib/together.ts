import type { CombineResponse } from '@scribe/shared/capture';

import { callCapture } from '@/lib/capture-api';
import { isOnline } from '@/lib/connectivity';
import { outbox } from '@/lib/outbox';
import { retryDelay } from '@/lib/outbox-logic';
import { storage, storageKeys } from '@/lib/storage';
import { combineOutcome, combineRequest, groupOf, parseTogether, togetherDue, type Together } from '@/lib/together-logic';

// Photos saved together (M13): the groups still to be made into one save. Each is kept on the
// phone until the server has answered, so it survives the app being closed and photos taken with
// no connection. Like the outbox it does no drawing: the capture provider listens to it.

export type TogetherEvents = {
  /** The server answered: the photos are one save, or the one photo that arrived is a save of its own. */
  onCombined: (group: Together, response: CombineResponse) => void;
  /** The server will not combine these: none of the photos arrived, or it refused. */
  onRefused: (group: Together) => void;
  /** A group that was undone was combined after all: the one save has to be removed. */
  onOrphan: (group: Together) => void;
};

let userId: string | null = null;
let groups: Together[] = [];
let events: TogetherEvents | null = null;
/** Photos still being converted on the phone: not in the outbox yet, so not "sent" either. */
const preparing = new Set<string>();
const inFlight = new Set<string>();
const attempts = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function persist() {
  if (userId) storage.set(storageKeys.together(userId), JSON.stringify(groups));
}

function drop(guideId: string) {
  groups = groups.filter((group) => group.guideId !== guideId);
  clearTimeout(timers.get(guideId));
  timers.delete(guideId);
  attempts.delete(guideId);
  persist();
}

async function ask(group: Together) {
  if (inFlight.has(group.guideId) || !userId) return;
  const owner = userId;
  inFlight.add(group.guideId);
  try {
    const sent = await callCapture<CombineResponse>(combineRequest(group));
    if (userId !== owner) return;
    const outcome = combineOutcome(sent);
    if (!groups.some((known) => known.guideId === group.guideId)) {
      // Undone while the request was on its way.
      if (sent.ok && sent.data.guide_id) events?.onOrphan(group);
      return;
    }
    if (outcome === 'keep') {
      const tried = (attempts.get(group.guideId) ?? 0) + 1;
      attempts.set(group.guideId, tried);
      clearTimeout(timers.get(group.guideId));
      timers.set(group.guideId, setTimeout(() => together.flush(), retryDelay(tried)));
      return;
    }
    drop(group.guideId);
    if (sent.ok) events?.onCombined(group, sent.data);
    else events?.onRefused(group);
  } finally {
    inFlight.delete(group.guideId);
  }
}

export const together = {
  /** Opens the signed-in person's groups. Call it before the outbox is opened: the outbox sends at once. */
  open(forUser: string, listener: TogetherEvents) {
    userId = forUser;
    events = listener;
    groups = parseTogether(storage.getString(storageKeys.together(forUser)));
  },

  close() {
    userId = null;
    events = null;
    groups = [];
    preparing.clear();
    attempts.clear();
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
  },

  /** The group a save belongs to: by the id of the one save, or of one of its photos. */
  find: (id: string): Together | null => groupOf(groups, id),

  /** A new group. Its photos are still being converted: `prepared` says when each one is done with. */
  add(group: Together) {
    group.itemIds.forEach((id) => preparing.add(id));
    groups = [...groups, group];
    persist();
  },

  /** A photo is in the outbox, or could not be read. Either way it no longer holds its group up. */
  prepared(id: string) {
    preparing.delete(id);
  },

  /** Undo: the group is forgotten. Its photos are removed by the caller. */
  remove(guideId: string) {
    drop(guideId);
  },

  /** Asks for every group whose photos the server has. Called when the outbox changes, on reconnect and on coming to the front. */
  flush() {
    if (!isOnline()) return;
    const entries = outbox.entries();
    for (const group of groups) {
      if (group.itemIds.some((id) => preparing.has(id)) || !togetherDue(group, entries)) continue;
      void ask(group);
    }
  },
};
