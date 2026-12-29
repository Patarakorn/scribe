import type { CaptureResponse } from '@scribe/shared/capture';
import { msUntilLocalMidnight } from '@scribe/shared/usage';

import { callCapture, uploadFiles, type Sent } from '@/lib/capture-api';
import { buildCreate } from '@/lib/capture-logic';
import { isOnline } from '@/lib/connectivity';
import { discardCapture, readBase64 } from '@/lib/files';
import { classifyFailure, isComplete, isHeld, markStep, parseOutbox, retryDelay, serializeOutbox, stepsFor, type OutboxEntry, type OutboxStep, type StepOutcome } from '@/lib/outbox-logic';
import { storage, storageKeys } from '@/lib/storage';

// Sends captures to Scribe and keeps them on the phone until every step has been acknowledged.
// One outbox for the signed-in person. It does no drawing: the capture provider listens to it.

export type OutboxEvents = {
  /** The list changed. */
  onChange: (entries: readonly OutboxEntry[]) => void;
  /** Scribe has the save and answered with where it filed it. */
  onCreated: (entry: OutboxEntry, response: CaptureResponse) => void;
  /** The connection went while a capture was being sent. */
  onWaiting: (entry: OutboxEntry) => void;
  /** The server will never accept this capture. */
  onRejected: (entry: OutboxEntry) => void;
  /**
   * The day's limit refused this capture (PRD 14). `kept` is false for one made just now, which is
   * gone, and true for one that was promised "Saved on this iPhone", which waits for tomorrow.
   */
  onLimit: (entry: OutboxEntry, kept: boolean) => void;
  /** A capture that was undone reached the server after all: it has to be removed there. */
  onOrphan: (id: string) => void;
};

let userId: string | null = null;
let entries: OutboxEntry[] = [];
let events: OutboxEvents | null = null;
const inFlight = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function persist() {
  if (userId) storage.set(storageKeys.outbox(userId), serializeOutbox(entries));
  events?.onChange(entries);
}

const find = (id: string) => entries.find((entry) => entry.id === id);

function replace(next: OutboxEntry) {
  entries = entries.map((entry) => (entry.id === next.id ? next : entry));
  persist();
}

function drop(id: string) {
  entries = entries.filter((entry) => entry.id !== id);
  clearTimeout(timers.get(id));
  timers.delete(id);
  persist();
}

export const outbox = {
  /** Opens the signed-in person's outbox and sends whatever is still in it. */
  open(forUser: string, listener: OutboxEvents) {
    userId = forUser;
    events = listener;
    entries = parseOutbox(storage.getString(storageKeys.outbox(forUser)));
    listener.onChange(entries);
    outbox.flush();
  },

  close() {
    userId = null;
    events = null;
    entries = [];
    timers.forEach((timer) => clearTimeout(timer));
    timers.clear();
  },

  entries: (): readonly OutboxEntry[] => entries,

  add(entry: OutboxEntry) {
    entries = [...entries, entry];
    persist();
    void send(entry.id);
  },

  /**
   * Changes a capture that has not been created yet, such as the Areas picked on the offline card.
   * False when it is too late: the server already has the capture, and has to be told directly.
   */
  update(id: string, patch: Partial<Pick<OutboxEntry, 'areaIds' | 'note'>>): boolean {
    const entry = find(id);
    if (!entry || entry.created || inFlight.has(id)) return false;
    replace({ ...entry, ...patch });
    return true;
  },

  /** Undo: stops sending. Returns the ids the server may already know, which the caller removes there. */
  cancel(ids: readonly string[]): string[] {
    const known: string[] = [];
    for (const id of ids) {
      const entry = find(id);
      cancelled.add(id);
      if (!entry) {
        // Already sent, or still being converted: the server is asked either way.
        known.push(id);
        continue;
      }
      // A create that is on its way may still land; `onOrphan` removes it when it does.
      if (entry.created) known.push(id);
      drop(id);
      discardCapture(id, true);
    }
    return known;
  },

  /** Sends everything that is not already being sent. Called on launch, on reconnect and on coming to the front. */
  flush() {
    for (const entry of entries) void send(entry.id);
  },

  wasCancelled: (id: string) => cancelled.has(id),
};

const cancelled = new Set<string>();

function outcomeOf(result: Sent<unknown>): StepOutcome {
  return result.ok ? 'ok' : classifyFailure(result.status, result.code);
}

async function run(entry: OutboxEntry, step: OutboxStep): Promise<StepOutcome> {
  if (step === 'create') {
    const triage = entry.file?.triageUri ? await readBase64(entry.file.triageUri) : null;
    const result = await callCapture(buildCreate(entry, triage));
    if (result.ok) {
      if (cancelled.has(entry.id)) events?.onOrphan(entry.id);
      else events?.onCreated(entry, result.data);
    }
    return outcomeOf(result);
  }
  if (step === 'upload') return outcomeOf(await uploadFiles(userId!, entry.id, entry.file!));
  const result = await callCapture<{ id: string }>({ action: 'uploaded', id: entry.id });
  // The server could not see the file: upload it again rather than give up.
  if (!result.ok && result.status === 409 && result.code === 'original_missing') return 'retry';
  return outcomeOf(result);
}

async function send(id: string) {
  if (inFlight.has(id) || !userId) return;
  const owner = userId;
  inFlight.add(id);
  try {
    for (;;) {
      const entry = find(id);
      if (!entry || userId !== owner) return;
      const steps = stepsFor(entry);
      if (steps.length === 0) break;
      // The day's limit refused it: nothing of it is sent again until the day has turned.
      if (isHeld(entry, Date.now())) return;

      if (!isOnline()) {
        if (!entry.waiting) replace({ ...entry, waiting: true });
        events?.onWaiting(entry);
        return;
      }

      const outcomes = await Promise.all(steps.map((step) => run(entry, step)));
      if (userId !== owner) return;

      let current: OutboxEntry | null | undefined = find(id);
      if (!current) return; // undone while it was being sent
      for (const [index, step] of steps.entries()) {
        if (!current) break;
        const outcome = outcomes[index];
        // A confirm that found no file sends the upload again.
        current =
          step === 'confirm' && outcome === 'retry'
            ? { ...current, uploaded: false, attempts: current.attempts + 1 }
            : markStep(current, step, outcome, outcome === 'limit' ? Date.now() + msUntilLocalMidnight(new Date(), current.timezone) : undefined);
      }
      const limited = outcomes.includes('limit');
      if (!current) {
        drop(id);
        discardCapture(id, true);
        if (limited) events?.onLimit(entry, false);
        else events?.onRejected(entry);
        return;
      }
      replace(current);

      if (limited) {
        // Kept for tomorrow. Coming to the front or back online also tries, and finds it held until then.
        events?.onLimit(current, true);
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => void send(id), Math.max(1000, (current.heldUntil ?? Date.now()) - Date.now() + 1000)));
        return;
      }

      if (outcomes.includes('offline')) {
        events?.onWaiting(current);
        return;
      }
      if (outcomes.includes('retry')) {
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => void send(id), retryDelay(current.attempts)));
        return;
      }
    }
    const done = find(id);
    if (done && isComplete(done)) {
      drop(id);
      discardCapture(id);
    }
  } finally {
    inFlight.delete(id);
  }
}
