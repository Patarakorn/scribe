// The recorder itself (PRD 8.1, 8.2): one recording at a time, cut into segments that overlap by
// a second so no speech falls between them. It owns the microphone and the journal; the uploader
// sends what it closes. It draws nothing: screens read `view()` and are told when it changes.
import { defaultRecordingTitle, OVERLAP_SECONDS, SEGMENT_SECONDS, type RecorderKind } from '@scribe/shared/recording';
import * as Battery from 'expo-battery';
import * as Crypto from 'expo-crypto';
import { Paths } from 'expo-file-system';
import { AppState } from 'react-native';

import { isOnline, onConnectivity } from '@/lib/connectivity';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { journals } from '@/lib/recorder/journal';
import { createMic, createStandInMic, prepareSession, releaseSession, type Mic } from '@/lib/recorder/mic';
import {
  clockOf,
  closedSeconds,
  closePart,
  isInterruption,
  lostSeconds,
  newJournal,
  noticeFor,
  openPart,
  reachedLimit,
  shouldRotate,
  withAttachments,
  type Attachment,
  type AttachmentKind,
  type Journal,
  type Notice,
  type NoticeEvent,
  type NoticeKind,
  type StopReason,
  type Timeline,
  type TypedNote,
} from '@/lib/recorder/recorder-logic';
import { uploader } from '@/lib/recorder/uploader';
import { supabase } from '@/lib/supabase';

/** Bars in the recorder's waveform, as on the board. */
export const WAVE_BARS = 34;
const TICK_MS = 100;
/** Test builds cut a segment every few seconds, so a flow sees several without waiting minutes. */
const SEGMENT = E2E ? 5 : SEGMENT_SECONDS;
const OVERLAP_MS = OVERLAP_SECONDS * 1000;
/** How often the battery and the free space are looked at. */
const CHECK_EVERY_MS = 60_000;
/** While the microphone is taken, how often it is asked for again. */
const RESUME_EVERY_MS = 2000;
/** How long a test build's stand-in phone call lasts. */
const E2E_CALL_SECONDS = 4;

export type RecorderView = {
  id: string;
  kind: RecorderKind;
  title: string;
  /** The person has typed a title of their own; until then a tap on it selects the whole default. */
  titleEdited: boolean;
  /** Paused by the person. */
  paused: boolean;
  /** The microphone is with a call or Siri. */
  interrupted: boolean;
  /** Seconds recorded. Stands still while paused. */
  clock: number;
  /** Loudness over the last few seconds, oldest first, each 0 to 1. */
  levels: readonly number[];
  parts: Timeline;
  notes: readonly TypedNote[];
  /** What was attached so far (M14), in the order it was attached. */
  attachments: readonly Attachment[];
  notice: Notice | null;
};

export type EngineEvents = {
  /** Stop was pressed, or the recording ended itself: the journal as it was closed. */
  onStopped: (journal: Journal, reason: StopReason) => void;
  /** The microphone could not be started. */
  /** The recording could not start. `id` is the one that was to be made. */
  onFailed: (id: string) => void;
};

let mic: Mic | null = null;
let current: RecorderView | null = null;
let events: EngineEvents | null = null;
const listeners = new Set<() => void>();

let ticker: ReturnType<typeof setInterval> | null = null;
let overlapTimer: ReturnType<typeof setTimeout> | null = null;
let titleTimer: ReturnType<typeof setTimeout> | null = null;
let rotating = false;
/** When each open file started, for telling an interruption from a pause. */
let openedAt = 0;
let lastResumeTry = 0;
let lastCheck = 0;
let leftAt: number | null = null;
let shown: Partial<Record<NoticeKind, boolean>> = {};
let unsubscribe: (() => void)[] = [];

/** One microphone operation at a time: opening and closing files must not cross. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

function emit() {
  listeners.forEach((listener) => listener());
}

function set(patch: Partial<RecorderView>) {
  if (!current) return;
  current = { ...current, ...patch };
  emit();
}

function notify(event: NoticeEvent) {
  if (!current) return;
  const notice = noticeFor(event, shown);
  if (!notice) return;
  shown = { ...shown, [notice.kind]: true };
  set({ notice });
}

function saveParts(parts: Timeline) {
  if (!current) return;
  journals.change(current.id, (journal) => ({ ...journal, parts }));
  set({ parts });
}

const fileName = (id: string, parts: Timeline) => `${id}-${String(parts.reduce((highest, part) => Math.max(highest, part.ord), -1) + 1).padStart(4, '0')}`;

/** Starts the next file. The clock it starts at is where the file before it has got to. */
async function openNext(gap = 0) {
  if (!mic || !current) return;
  const id = current.id;
  const file = await mic.open(fileName(id, current.parts));
  if (!current || current.id !== id) return;
  const older = current.parts.find((part) => part.t_end === null);
  const begun = mic.status().seconds;
  // Where the file before it has got to, less what this one has already taken in.
  const tStart = older ? older.t_start + Math.max(0, mic.oldestSeconds() - begun) : closedSeconds(current.parts);
  openedAt = Date.now() - begun * 1000;
  saveParts(openPart(current.parts, file, tStart, gap));
}

/** Finishes the oldest open file and hands it to the uploader. */
async function closeOldest() {
  if (!mic || !current) return;
  const oldest = current.parts.find((part) => part.t_end === null);
  if (!oldest) return;
  const id = current.id;
  const held = await mic.close();
  if (!current || current.id !== id) return;
  saveParts(closePart(current.parts, oldest.ord, oldest.t_start + (held ?? 0)));
  uploader.kick(id);
}

async function closeAll() {
  if (overlapTimer) clearTimeout(overlapTimer);
  overlapTimer = null;
  rotating = false;
  while (mic && current?.parts.some((part) => part.t_end === null)) await closeOldest();
}

/** A minute is up: the next file starts, and a second later the one before it stops. */
function rotate() {
  rotating = true;
  void inTurn(async () => {
    try {
      await openNext();
    } catch {
      // The file before goes on recording; the next tick tries again.
      rotating = false;
      return;
    }
    overlapTimer = setTimeout(() => {
      overlapTimer = null;
      void inTurn(async () => {
        await closeOldest().catch(() => undefined);
        rotating = false;
      });
    }, OVERLAP_MS);
  });
}

/** The microphone is back after a call: what was recorded before it is closed, and a new file starts with the gap noted. */
function afterInterruption(lost: number) {
  rotating = true;
  const at = current?.clock ?? 0;
  void inTurn(async () => {
    try {
      await closeAll();
      rotating = true;
      await openNext(lost);
    } catch {
      // Left as it is: the tick asks for the microphone again.
    }
    rotating = false;
    set({ interrupted: false });
    notify({ type: 'interruption', at });
  });
}

async function lookAround() {
  if (!current) return;
  try {
    const [level, state] = await Promise.all([Battery.getBatteryLevelAsync(), Battery.getBatteryStateAsync()]);
    notify({ type: 'battery', level, charging: state === Battery.BatteryState.CHARGING || state === Battery.BatteryState.FULL });
  } catch {
    // No battery to read (a simulator): no warning.
  }
  try {
    notify({ type: 'storage', freeBytes: Paths.availableDiskSpace });
  } catch {
    // Unknown free space: no warning.
  }
}

function tick() {
  if (!mic || !current || current.paused) return;
  const now = Date.now();
  const status = mic.status();
  if (mic.count() === 0) return;

  const clock = clockOf(current.parts, status.seconds);
  const visible = AppState.currentState === 'active';

  if (!status.recording && !rotating) {
    if (!current.interrupted) set({ interrupted: true });
    if (now - lastResumeTry >= RESUME_EVERY_MS) {
      lastResumeTry = now;
      mic.resume();
    }
    return;
  }

  if (!rotating) {
    const lost = lostSeconds({ openedAtMs: openedAt, nowMs: now, recordedMs: status.seconds * 1000 });
    if (isInterruption(lost)) {
      afterInterruption(lost);
      return;
    }
    if (current.interrupted) set({ interrupted: false });
    if (reachedLimit(clock)) {
      void recorder.stop('limit');
      return;
    }
    if (shouldRotate(current.parts, clock, SEGMENT)) rotate();
  }

  notify({ type: 'clock', seconds: clock });
  if (now - lastCheck >= CHECK_EVERY_MS) {
    lastCheck = now;
    void lookAround();
  }

  // Nobody is looking while the app is in the background: the clock and the bars can wait.
  if (!visible) {
    if (Math.floor(clock) !== Math.floor(current.clock)) current = { ...current, clock };
    return;
  }
  set({ clock, levels: [...current.levels.slice(1), status.level] });
}

function watch() {
  ticker = setInterval(tick, TICK_MS);
  const app = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      if (leftAt !== null) notify({ type: 'foreground', awaySeconds: (Date.now() - leftAt) / 1000 });
      leftAt = null;
      emit();
    } else if (leftAt === null) leftAt = Date.now();
  });
  let online = isOnline();
  const network = onConnectivity(() => {
    const now = isOnline();
    if (online && !now) notify({ type: 'offline' });
    online = now;
  });
  unsubscribe = [() => app.remove(), network];
  if (!online) notify({ type: 'offline' });
}

function unwatch() {
  if (ticker) clearInterval(ticker);
  if (overlapTimer) clearTimeout(overlapTimer);
  if (titleTimer) clearTimeout(titleTimer);
  ticker = overlapTimer = titleTimer = null;
  unsubscribe.forEach((stop) => stop());
  unsubscribe = [];
  rotating = false;
  leftAt = null;
}

export const recorder = {
  listen(listener: EngineEvents | null) {
    events = listener;
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  view: (): RecorderView | null => current,
  activeId: (): string | null => current?.id ?? null,

  /** Starts a recording. The microphone has been allowed by now. Does nothing while one is running. */
  start(kind: RecorderKind, options: { /** The save this voice note is added to (M14). */ joins?: string } = {}) {
    if (current || !journals.owner()) return;
    const now = new Date();
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const journal = newJournal({ id: Crypto.randomUUID(), kind, title: defaultRecordingTitle(kind, now, timezone), capturedAt: now.toISOString(), timezone, ...(options.joins ? { joins: options.joins } : {}) });
    journals.put(journal);
    shown = {};
    lastCheck = 0;
    lastResumeTry = 0;
    current = { id: journal.id, kind, title: journal.title, titleEdited: false, paused: false, interrupted: false, clock: 0, levels: Array.from({ length: WAVE_BARS }, () => 0), parts: [], notes: [], attachments: [], notice: null };
    mic = E2E ? createStandInMic(async () => (await fixtureFiles('segment'))[0].uri) : createMic();
    emit();
    // The server learns of the recording at once, so its row can appear while it runs.
    uploader.kick(journal.id);
    void inTurn(async () => {
      try {
        if (!E2E) await prepareSession();
        await openNext();
        watch();
      } catch {
        const failed = journals.get(journal.id);
        current = null;
        mic = null;
        if (failed) journals.put({ ...failed, stopped: { duration: 0, recovered: false } });
        uploader.kick(journal.id);
        emit();
        events?.onFailed(journal.id);
      }
    });
  },

  pause() {
    if (!current || current.paused) return;
    set({ paused: true });
    // The files are closed, not held open: what was said so far is sent and safe.
    void inTurn(async () => {
      await closeAll().catch(() => undefined);
      if (current) set({ clock: closedSeconds(current.parts), interrupted: false });
    });
  },

  resume() {
    if (!current || !current.paused) return;
    set({ paused: false });
    void inTurn(async () => {
      if (!current || current.paused || current.parts.some((part) => part.t_end === null)) return;
      await openNext().catch(() => undefined);
    });
  },

  /** Ends the recording. What is on the phone is sent by the uploader, now or when there is a connection. */
  stop(reason: StopReason = 'stop'): Promise<void> {
    return inTurn(async () => {
      if (!current) return;
      const id = current.id;
      unwatch();
      await closeAll().catch(() => undefined);
      const closed = journals.change(id, (journal) => ({ ...journal, stopped: { duration: closedSeconds(journal.parts), recovered: false } }));
      current = null;
      mic = null;
      emit();
      if (!E2E) await releaseSession().catch(() => undefined);
      if (closed) events?.onStopped(closed, reason);
      uploader.kick(id);
    });
  },

  /** The server will not take this recording today: it ends and nothing of it is kept. */
  discard(): Promise<void> {
    return inTurn(async () => {
      if (!current) return;
      const id = current.id;
      unwatch();
      await closeAll().catch(() => undefined);
      current = null;
      mic = null;
      emit();
      if (!E2E) await releaseSession().catch(() => undefined);
      uploader.cancel(id);
    });
  },

  setTitle(title: string) {
    if (!current) return;
    const id = current.id;
    set({ title, titleEdited: true });
    const kept = title.trim();
    if (!kept) return;
    journals.change(id, (journal) => ({ ...journal, title: kept, titleEdited: true }));
    // The row that shows while recording reads the server's title, so it is told too, once the typing stops.
    if (titleTimer) clearTimeout(titleTimer);
    titleTimer = setTimeout(() => {
      if (journals.get(id)?.sync.started) void supabase.from('items').update({ title: kept }).eq('id', id).then(() => undefined);
    }, 800);
  },

  /** A typed line, stamped with the clock. */
  addNote(text: string) {
    const line = text.trim();
    if (!current || !line) return;
    const note: TypedNote = { id: Crypto.randomUUID(), t: Math.floor(current.clock), text: line.slice(0, 2000) };
    const journal = journals.change(current.id, (entry) => ({ ...entry, notes: [...entry.notes, note] }));
    if (!journal) return;
    set({ notes: journal.notes });
    uploader.kick(current.id);
  },

  /** Seconds recorded so far: the moment something attached now belongs at. */
  clock: (): number => current?.clock ?? 0,

  /**
   * Things attached to the recording being made (M14), at `clock` seconds. They are written in
   * the journal so the recorder can show them; each is sent as a capture of its own by the
   * capture provider, never with the audio, so Stop is not held back by them.
   */
  addAttachments(things: readonly { id: string; kind: AttachmentKind }[], clock: number) {
    if (!current || things.length === 0) return;
    const journal = journals.change(current.id, (entry) => withAttachments(entry, things, clock));
    if (journal) set({ attachments: journal.attachments ?? [] });
  },

  dismissNotice() {
    if (current?.notice) set({ notice: null });
  },

  /** Test builds only: a phone call that takes the microphone for a few seconds. */
  interruptForTest() {
    mic?.interrupt?.(E2E_CALL_SECONDS);
  },
};
