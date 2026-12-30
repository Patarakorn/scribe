// The rules of the recorder (PRD 8). No React and nothing native here, so it can be tested:
// how a recording is cut into segments, what the screen says, what is sent to the server and in
// which order, and what is kept after the app was killed.
import { clockLabel } from '@scribe/shared/links';
import { MAX_RECORDING_SECONDS, SEGMENT_SECONDS, stitchSegments, type RecorderKind } from '@scribe/shared/recording';
import { limitMessage, RECORDING_DAY_STOP, type CaptureLimit } from '@scribe/shared/usage';

// ---------------------------------------------------------------- the timeline of segments

/** One audio file. Times are seconds of recording, so a pause or a phone call takes none. */
export type Part = {
  ord: number;
  /** The file's name in the recordings folder. */
  file: string;
  t_start: number;
  /** Null while the file is still being written. */
  t_end: number | null;
  /** Seconds at its start that the segment before it also holds. */
  overlap: number;
  /** Seconds lost to an interruption just before it. */
  gap: number;
};
export type Timeline = readonly Part[];

const round = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** A new file starts recording. The one before may still be open: the two then overlap. */
export function openPart(parts: Timeline, file: string, tStart: number, gap = 0): Timeline {
  const ord = parts.reduce((highest, part) => Math.max(highest, part.ord), -1) + 1;
  return [...parts, { ord, file, t_start: round(tStart), t_end: null, overlap: 0, gap: Math.max(0, Math.round(gap)) }];
}

/** A file is finished. What it recorded past the start of the next one is that one's overlap. */
export function closePart(parts: Timeline, ord: number, tEnd: number): Timeline {
  const closed = parts.find((part) => part.ord === ord);
  if (!closed) return parts;
  const end = round(Math.max(tEnd, closed.t_start));
  const next = parts.find((part) => part.ord > ord);
  return parts.map((part) => {
    if (part.ord === ord) return { ...part, t_end: end };
    if (next && part.ord === next.ord) return { ...part, overlap: round(Math.max(0, end - part.t_start)) };
    return part;
  });
}

/** Seconds recorded and safely in closed files. */
export function closedSeconds(parts: Timeline): number {
  return parts.reduce((latest, part) => (part.t_end === null ? latest : Math.max(latest, part.t_end)), 0);
}

/** The clock on the screen. `openSeconds` is how long the newest open file has been recording. */
export function clockOf(parts: Timeline, openSeconds: number): number {
  const newest = parts[parts.length - 1];
  if (!newest) return 0;
  return newest.t_end === null ? round(newest.t_start + Math.max(0, openSeconds)) : closedSeconds(parts);
}

/** Time for the next file: the newest one is a minute long, and the one before it is closed. */
export function shouldRotate(parts: Timeline, clock: number, segmentSeconds = SEGMENT_SECONDS): boolean {
  const open = parts.filter((part) => part.t_end === null);
  if (open.length !== 1) return false;
  return clock - open[0].t_start >= segmentSeconds;
}

export function reachedLimit(clock: number): boolean {
  return clock >= MAX_RECORDING_SECONDS;
}

// ---------------------------------------------------------------- interruptions

/**
 * iOS pauses the microphone for a phone call or Siri and says nothing to the app. What gives it
 * away is time that passed while the file did not grow.
 */
export function lostSeconds(at: { openedAtMs: number; nowMs: number; recordedMs: number }): number {
  return Math.max(0, (at.nowMs - at.openedAtMs - at.recordedMs) / 1000);
}

/** A busy phone drifts by a few hundred milliseconds; a call takes much longer. */
export const INTERRUPTION_SECONDS = 2;
export function isInterruption(lost: number): boolean {
  return lost >= INTERRUPTION_SECONDS;
}

// ---------------------------------------------------------------- notices

export type NoticeKind = 'bg' | 'call' | 'signal' | 'battery' | 'storage' | 'cost';
export type Notice = { kind: NoticeKind; text: string };
export type NoticeEvent =
  | { type: 'foreground'; awaySeconds: number }
  | { type: 'interruption'; at: number }
  | { type: 'offline' }
  | { type: 'battery'; level: number; charging: boolean }
  | { type: 'storage'; freeBytes: number }
  | { type: 'clock'; seconds: number };

const AWAY_SECONDS = 3;
const LOW_BATTERY = 0.2;
/** Four hours of audio, the point at which the phone itself starts to complain. */
const LOW_STORAGE_BYTES = 200 * 1024 * 1024;
const COST_AFTER_SECONDS = 30 * 60;

export const NOTICES = {
  bg: 'Still recording. Scribe keeps listening in the background.',
  call: (at: number) => `Paused for a call at ${clockLabel(at)}. Recording again.`,
  signal: 'No signal. Saving on this iPhone, will catch up.',
  battery: (level: number) => `${Math.round(level * 100)}% battery left.`,
  // Not drawn on the boards (PRD 17): built in the same words as the four that are.
  storage: 'This iPhone is almost full. Recording may stop.',
  cost: 'Long recordings use more battery.',
} as const;

/** The message when a recording stops itself at six hours. */
export const LIMIT_TOAST = 'Stopped at 6 hours, the longest one recording can be.';

/** Why a recording ended: the person, six hours in one recording, or the day's eight hours. */
export type StopReason = 'stop' | 'limit' | 'day';

/** What to say when a recording stopped itself, or null when the person stopped it. */
export function stopToast(reason: StopReason): string | null {
  return reason === 'limit' ? LIMIT_TOAST : reason === 'day' ? RECORDING_DAY_STOP : null;
}

/** What to say when the server will not start a recording today. */
export function startRefusal(limit: CaptureLimit): { text: string; sub: string } {
  return limitMessage(limit);
}
export const MIC_OFF = { title: 'Microphone is off for Scribe', body: 'Turn it on in Settings to record.', action: 'Open Settings' } as const;
export const MIC_REASON = 'To record lectures, meetings and voice notes.';

/** What to tell the person about something that happened, or null. `shown` is what this recording has shown already. */
export function noticeFor(event: NoticeEvent, shown: Partial<Record<NoticeKind, boolean>>): Notice | null {
  switch (event.type) {
    case 'foreground':
      return !shown.bg && event.awaySeconds >= AWAY_SECONDS ? { kind: 'bg', text: NOTICES.bg } : null;
    case 'interruption':
      return { kind: 'call', text: NOTICES.call(event.at) };
    case 'offline':
      return { kind: 'signal', text: NOTICES.signal };
    case 'battery':
      return !shown.battery && !event.charging && event.level >= 0 && event.level <= LOW_BATTERY ? { kind: 'battery', text: NOTICES.battery(event.level) } : null;
    case 'storage':
      return !shown.storage && event.freeBytes < LOW_STORAGE_BYTES ? { kind: 'storage', text: NOTICES.storage } : null;
    case 'clock':
      return !shown.cost && event.seconds >= COST_AFTER_SECONDS ? { kind: 'cost', text: NOTICES.cost } : null;
  }
}

// ---------------------------------------------------------------- labels

export const statusLabel = (paused: boolean): string => (paused ? 'Paused' : 'Live');
export const pillLabel = (paused: boolean, seconds: number): string => (paused ? `Paused ${clockLabel(seconds)}` : clockLabel(seconds));
export const rowClock = (paused: boolean, seconds: number): string => (paused ? `Paused · ${clockLabel(seconds)}` : clockLabel(seconds));

// ---------------------------------------------------------------- transcript so far

/** A segment as the server has it. */
export type Heard = {
  ord: number;
  t_start: number;
  t_end: number;
  overlap: number;
  gap: number;
  status: 'queued' | 'transcribing' | 'done' | 'failed';
  text: string | null;
};
export type TypedNote = { id: string; t: number; text: string };
export type LiveLine = { key: string; t: number; text: string; note: boolean };

/** The lines in the recorder's box: what has been transcribed so far, with the typed notes where they were typed. */
export function liveLines(heard: readonly Heard[], notes: readonly TypedNote[]): LiveLine[] {
  const done = heard.filter((segment) => segment.status === 'done' && segment.text !== null);
  const said: LiveLine[] = stitchSegments(done).map((line, index) => ({ key: `line-${index}`, t: line.t, text: line.text, note: false }));
  const lines = [...said];
  for (const note of [...notes].sort((a, b) => a.t - b.t)) {
    let at = lines.length;
    // After everything said, or typed, up to that moment.
    for (let index = lines.length - 1; index >= 0; index--) {
      if (lines[index].t <= note.t) break;
      at = index;
    }
    lines.splice(at, 0, { key: note.id, t: note.t, text: note.text, note: true });
  }
  return lines;
}

/** A finished minute is still being transcribed. */
export function catchingUp(parts: Timeline, heard: readonly Heard[]): boolean {
  const settled = new Set(heard.filter((segment) => segment.status === 'done' || segment.status === 'failed').map((segment) => segment.ord));
  return parts.some((part) => part.t_end !== null && !settled.has(part.ord));
}

// ---------------------------------------------------------------- the journal: what is sent, in order

export type Sync = {
  /** The server has the recording. */
  started: boolean;
  /** Segments whose audio is in storage. */
  uploaded: number[];
  /** Segments the server has been told about. */
  told: number[];
  /** Typed notes the server has. */
  notes: string[];
  stopped: boolean;
  /** Failures in a row, for the wait before the next try. */
  attempts: number;
  /** It began with no connection, so the person was told it is kept: a limit never drops it. */
  promised?: boolean;
  /** Refused by a day's limit and kept: not sent again before this time. */
  heldUntil?: number;
};

/** Everything about one recording that must outlive the app: kept on the phone and rewritten at every change. */
export type Journal = {
  id: string;
  kind: RecorderKind;
  title: string;
  /** The person typed a title: Scribe then keeps it. */
  titleEdited: boolean;
  capturedAt: string;
  timezone: string;
  parts: Timeline;
  notes: TypedNote[];
  /** Set at Stop. `recovered` when the app was killed and this is what was left. */
  stopped: { duration: number; recovered: boolean } | null;
  sync: Sync;
  /** A voice note recorded from "Add to this save" (M14): the save it is added to. */
  joins?: string;
};

export function newJournal(start: { id: string; kind: RecorderKind; title: string; capturedAt: string; timezone: string; joins?: string }): Journal {
  return { ...start, titleEdited: false, parts: [], notes: [], stopped: null, sync: { started: false, uploaded: [], told: [], notes: [], stopped: false, attempts: 0 } };
}

export type Step = { kind: 'start' } | { kind: 'note'; id: string } | { kind: 'upload'; ord: number } | { kind: 'tell'; ord: number } | { kind: 'stop' };

/** The next thing to send, or null when there is nothing to send right now. */
export function nextStep(journal: Journal): Step | null {
  const { sync } = journal;
  if (sync.stopped) return null;
  if (!sync.started) return { kind: 'start' };
  const note = journal.notes.find((entry) => !sync.notes.includes(entry.id));
  if (note) return { kind: 'note', id: note.id };
  for (const part of journal.parts) {
    if (part.t_end === null) continue;
    if (!sync.uploaded.includes(part.ord)) return { kind: 'upload', ord: part.ord };
    if (!sync.told.includes(part.ord)) return { kind: 'tell', ord: part.ord };
  }
  // Stop goes last: the server reads the whole recording as soon as it hears it.
  return journal.stopped && journal.parts.every((part) => part.t_end !== null) ? { kind: 'stop' } : null;
}

export function applyStep(journal: Journal, step: Step): Journal {
  const sync = { ...journal.sync, attempts: 0 };
  if (step.kind === 'start') sync.started = true;
  else if (step.kind === 'note') sync.notes = [...sync.notes, step.id];
  else if (step.kind === 'upload') sync.uploaded = [...sync.uploaded, step.ord];
  else if (step.kind === 'tell') sync.told = [...sync.told, step.ord];
  else sync.stopped = true;
  return { ...journal, sync };
}

/** True while a kept recording waits for the day to turn. */
export const isHeldBack = (journal: Journal, now: number): boolean => !journal.sync.started && journal.sync.heldUntil !== undefined && now < journal.sync.heldUntil;

export const failedStep = (journal: Journal): Journal => ({ ...journal, sync: { ...journal.sync, attempts: journal.sync.attempts + 1 } });

export function isSynced(journal: Journal): boolean {
  return journal.sync.stopped;
}

/** Shorter than this is a slip of the finger, not a recording. */
const SHORTEST_SECONDS = 1;
/** Stopped before it held anything: nothing is saved. */
export function shouldDiscard(journal: Journal): boolean {
  if (!journal.stopped) return false;
  return journal.parts.length === 0 || journal.stopped.duration < SHORTEST_SECONDS;
}

export function retryDelayMs(attempts: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempts, 10));
}

// ---------------------------------------------------------------- after the app was killed

/**
 * What is left of a recording the app did not get to stop. A file that was still being written
 * cannot be read, so the open segment is lost (PRD 8.3); every closed one is kept.
 */
export function recover(journal: Journal, exists: (file: string) => boolean): Journal {
  if (journal.stopped) return journal;
  const parts = journal.parts.filter((part) => part.t_end !== null && (journal.sync.uploaded.includes(part.ord) || exists(part.file)));
  return { ...journal, parts, stopped: { duration: closedSeconds(parts), recovered: true } };
}
