// Sends recordings to Scribe, one step at a time and in order (see `nextStep`): the recording
// itself, the typed notes, each closed segment's audio and then its times, and Stop last. Every
// step that is acknowledged is written down, so a lost connection or a killed app picks up where
// it left off. It draws nothing: the recorder provider listens.
import type { CaptureResponse, RecordSegmentResponse, RecordStartResponse } from '@scribe/shared/capture';
import { audioPath, BUCKET_AUDIO, MAX_OVERLAP_SECONDS, SEGMENT_MIME } from '@scribe/shared/recording';
import { msUntilLocalMidnight, type CaptureLimit } from '@scribe/shared/usage';

import { callCapture, type Sent } from '@/lib/capture-api';
import { isOnline } from '@/lib/connectivity';
import { classifyFailure } from '@/lib/outbox-logic';
import { pages } from '@/lib/pages';
import { journals } from '@/lib/recorder/journal';
import { deleteRecordingFiles, recordingFile } from '@/lib/recorder/mic';
import { applyStep, failedStep, isHeldBack, isSynced, nextStep, retryDelayMs, shouldDiscard, type Journal, type Step } from '@/lib/recorder/recorder-logic';
import { supabase } from '@/lib/supabase';

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;

export type UploaderEvents = {
  /** Scribe has the stopped recording and answered with where it filed it. */
  onSaved: (journal: Journal, response: CaptureResponse) => void;
  /** A segment's times reached the server: its words will follow. */
  onTold: (id: string) => void;
  /** The recording cannot be saved. */
  onRejected: (journal: Journal) => void;
  /**
   * The day's limit refused the recording (PRD 14). `kept` when it began with no connection: it
   * stays on the phone and goes tomorrow. Otherwise the listener ends it and nothing is saved.
   */
  onLimit: (journal: Journal, limit: CaptureLimit, kept: boolean) => void;
  /** The day reached its eight hours while this one ran: the listener stops it, and all of it is kept. */
  onDayLimit: (id: string) => void;
};

let events: UploaderEvents | null = null;
const inFlight = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

type Outcome = 'ok' | 'offline' | 'retry' | 'skip' | 'again' | 'closed' | 'gone' | 'captures' | 'recording';

/** A failure by its status alone. The day's limits are named in the answer and read where they can happen. */
function failureOf(status: number | null): 'offline' | 'retry' | 'reject' {
  const failure = classifyFailure(status);
  return failure === 'limit' ? 'retry' : failure;
}

function outcomeOf(result: Sent<unknown>): Outcome {
  if (result.ok) return 'ok';
  const failure = failureOf(result.status);
  return failure === 'reject' ? 'gone' : failure;
}

async function uploadAudio(userId: string, journal: Journal, ord: number): Promise<Outcome> {
  const part = journal.parts.find((entry) => entry.ord === ord);
  if (!part) return 'skip';
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data.session?.access_token;
  if (!token) return 'retry';
  try {
    const file = recordingFile(part.file);
    if (!file.exists) return 'skip';
    // A background transfer: it goes on after the app leaves the screen (PRD 8.2).
    const result = await file.upload(`${SUPABASE_URL}/storage/v1/object/${BUCKET_AUDIO}/${audioPath(userId, journal.id, ord)}`, {
      httpMethod: 'POST',
      mimeType: SEGMENT_MIME,
      headers: { Authorization: `Bearer ${token}`, apikey: PUBLISHABLE_KEY, 'Content-Type': SEGMENT_MIME, 'x-upsert': 'true' },
    });
    if (result.status >= 200 && result.status < 300) return 'ok';
    // Refused for good (too large, not allowed): the recording goes on without this minute.
    return failureOf(result.status) === 'reject' ? 'skip' : 'retry';
  } catch {
    return 'offline';
  }
}

async function run(userId: string, journal: Journal, step: Step): Promise<Outcome> {
  if (step.kind === 'start') {
    const result = await callCapture<RecordStartResponse>({
      action: 'record_start',
      id: journal.id,
      captured_at: journal.capturedAt,
      timezone: journal.timezone,
      title: journal.title,
      title_edited: journal.titleEdited,
      ...(journal.joins ? { joins: journal.joins } : {}),
    });
    if (!result.ok && result.status === 429 && result.code === 'limit') return result.limit ?? 'captures';
    return outcomeOf(result);
  }

  if (step.kind === 'note') {
    const note = journal.notes.find((entry) => entry.id === step.id);
    if (!note) return 'skip';
    const { error, status } = await supabase.from('recording_notes').upsert({ id: note.id, item_id: journal.id, t_seconds: note.t, text: note.text }, { onConflict: 'id' });
    if (!error) return 'ok';
    const outcome = failureOf(status > 0 ? status : null);
    // A note the server will never take must not hold up the audio.
    return outcome === 'reject' ? 'skip' : outcome;
  }

  if (step.kind === 'upload') return uploadAudio(userId, journal, step.ord);

  if (step.kind === 'tell') {
    const part = journal.parts.find((entry) => entry.ord === step.ord);
    if (!part || part.t_end === null) return 'skip';
    const result = await callCapture<RecordSegmentResponse>({
      action: 'segment',
      id: journal.id,
      ord: part.ord,
      t_start: part.t_start,
      t_end: part.t_end,
      overlap: Math.min(part.overlap, MAX_OVERLAP_SECONDS),
      gap: part.gap,
    });
    if (result.ok) {
      if (result.data.limit) events?.onDayLimit(journal.id);
      return 'ok';
    }
    if (result.status === 409 && result.code === 'audio_missing') return 'again';
    // Closed on the server already (it gives up on a recording nobody stops for two days).
    if (result.status === 409 && result.code === 'closed') return 'closed';
    if (result.status === 404) return 'gone';
    const outcome = failureOf(result.status);
    return outcome === 'reject' ? 'skip' : outcome;
  }

  const result = await callCapture<CaptureResponse>({
    action: 'record_stop',
    id: journal.id,
    duration_seconds: Math.round(journal.stopped?.duration ?? 0),
    title: journal.title,
    title_edited: journal.titleEdited,
    ...(journal.stopped?.recovered ? { recovered: true } : {}),
  });
  if (result.ok) {
    events?.onSaved(journal, result.data);
    return 'ok';
  }
  if (result.status === 409) return 'closed';
  return outcomeOf(result);
}

function finish(journal: Journal) {
  deleteRecordingFiles(journal.parts.map((part) => part.file));
  journals.drop(journal.id);
  clearTimeout(timers.get(journal.id));
  timers.delete(journal.id);
}

function later(id: string, attempts: number) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => void send(id), retryDelayMs(attempts)));
}

/** Tries again once the day has turned. A timer cannot wait longer than about 24 days; a day is well inside that. */
function hold(id: string, heldUntil: number) {
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => void send(id), Math.max(1000, heldUntil - Date.now() + 1000)));
}

async function send(id: string) {
  const owner = journals.owner();
  if (inFlight.has(id) || !owner) return;
  inFlight.add(id);
  try {
    for (;;) {
      const journal = journals.get(id);
      if (!journal || journals.owner() !== owner) return;

      if (shouldDiscard(journal)) {
        // Nothing worth keeping. If the server already has the row, it goes too.
        if (journal.sync.started) {
          await supabase.from('items').update({ deleted_at: new Date().toISOString() }).eq('id', id);
          // What was attached while it ran is not thrown away with it: each becomes a save of its own (M14).
          void pages.release([id], { tell: true });
        }
        finish(journal);
        return;
      }
      if (isSynced(journal)) {
        finish(journal);
        return;
      }
      const step = nextStep(journal);
      if (!step) return;
      // Kept past a day's limit: it goes when the day turns.
      if (isHeldBack(journal, Date.now())) {
        hold(id, journal.sync.heldUntil ?? 0);
        return;
      }
      // Nothing is tried without a connection: the audio waits on the phone, and is never refused later.
      if (!isOnline()) {
        if (!journal.sync.started && !journal.sync.promised) journals.change(id, (current) => ({ ...current, sync: { ...current.sync, promised: true } }));
        return;
      }

      const outcome = await run(owner, journal, step);
      if (journals.owner() !== owner || !journals.get(id)) return;

      if (outcome === 'ok' || outcome === 'skip') {
        journals.change(id, (current) => {
          // A segment that cannot be sent is left out, so Stop is not held back by it.
          const kept = outcome === 'skip' && step.kind === 'upload' ? { ...current, parts: current.parts.filter((part) => part.ord !== step.ord) } : current;
          return outcome === 'skip' && step.kind === 'upload' ? { ...kept, sync: { ...kept.sync, attempts: 0 } } : applyStep(kept, step);
        });
        if (step.kind === 'tell') events?.onTold(id);
        continue;
      }
      if (outcome === 'closed') {
        journals.change(id, (current) => ({ ...current, sync: { ...current.sync, stopped: true } }));
        continue;
      }
      if (outcome === 'captures' || outcome === 'recording') {
        const refused = journals.get(id);
        if (!refused) return;
        if (!refused.sync.promised) {
          // The listener ends the recording if it is still running, and drops it.
          events?.onLimit(refused, outcome, false);
          return;
        }
        const heldUntil = Date.now() + msUntilLocalMidnight(new Date(), refused.timezone);
        const held = journals.change(id, (current) => ({ ...current, sync: { ...current.sync, heldUntil } }));
        hold(id, heldUntil);
        if (held) events?.onLimit(held, outcome, true);
        return;
      }
      if (outcome === 'gone') {
        const gone = journals.get(id);
        if (gone) {
          finish(gone);
          events?.onRejected(gone);
        }
        return;
      }
      const failed = journals.change(id, (current) => {
        const next = failedStep(current);
        // The server could not see the file: send it again.
        if (outcome === 'offline' && step.kind === 'start') next.sync.promised = true;
        return outcome === 'again' && step.kind === 'tell' ? { ...next, sync: { ...next.sync, uploaded: next.sync.uploaded.filter((ord) => ord !== step.ord) } } : next;
      });
      // Offline by the phone's own account: the reconnect sends it. Otherwise try again by the clock.
      if (outcome === 'offline' && !isOnline()) return;
      later(id, failed?.sync.attempts ?? 1);
      return;
    }
  } finally {
    inFlight.delete(id);
  }
}

export const uploader = {
  listen(listener: UploaderEvents | null) {
    events = listener;
    if (!listener) {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    }
  },

  /** Something changed for this recording: send what can be sent. */
  kick(id: string) {
    void send(id);
  },

  /** On launch, on reconnect and on coming to the front. */
  flush() {
    for (const journal of journals.all()) void send(journal.id);
  },

  /** Undo on the card: the recording is dropped from the phone. The caller removes it from the server. */
  cancel(id: string) {
    const journal = journals.get(id);
    if (journal) finish(journal);
  },

  /** True while this recording has something that could not be sent yet. */
  waiting: (id: string): boolean => {
    const journal = journals.get(id);
    return Boolean(journal && !isSynced(journal) && nextStep(journal) !== null);
  },
};
