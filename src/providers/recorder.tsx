import { NOTHING_RECORDED, type RecorderKind } from '@scribe/shared/recording';
import { createContext, use, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useOnline } from '@/lib/connectivity';
import { haptic } from '@/lib/haptics';
import { recorder, type RecorderView } from '@/lib/recorder/engine';
import { journals } from '@/lib/recorder/journal';
import { recordingFile } from '@/lib/recorder/mic';
import type { ComposeInput } from '@/lib/compose-logic';
import { ATTACH_ENDED, ATTACH_FULL, attachRoom, attachTarget, catchingUp, liveLines, recover, shouldDiscard, startRefusal, stopToast, type Heard, type LiveLine } from '@/lib/recorder/recorder-logic';
import { uploader } from '@/lib/recorder/uploader';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/providers/auth';
import { LIMIT_TOAST_MS, useCapture } from '@/providers/capture';
import { useToast } from '@/providers/toast';

type RecorderApi = {
  /** The recording being made, or null. Changes several times a second while it runs. */
  view: RecorderView | null;
  /** "Transcript so far": what has been transcribed, with the typed notes in place. */
  lines: LiveLine[];
  /** A finished minute has no words yet. */
  catching: boolean;
  start: (kind: RecorderKind) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  setTitle: (title: string) => void;
  addNote: (text: string) => void;
  dismissNotice: () => void;
  /**
   * Whether things can be attached to the recording being made (M14). Not to a voice note that
   * is itself being added to a save: that save is the one it all belongs to.
   */
  canAttach: boolean;
  /** Seconds recorded so far: read when Attach is tapped, so a slow choice in a picker still lands at that moment. */
  clockNow: () => number;
  /** Attaches photos or a PDF at `t` seconds. What does not fit in a recording's twenty is left out, and said. */
  /** `chosenFor`: the recording that was running when the person chose to attach. */
  attach: (attachments: readonly ComposeInput[], t: number, chosenFor: string) => void;
};

const RecorderContext = createContext<RecorderApi | null>(null);

const HEARD_COLUMNS = 'ord,t_start_seconds,t_end_seconds,overlap_seconds,gap_seconds,status,text';
/** The live feed does the work; this catches whatever it missed. */
const HEARD_EVERY_MS = 6000;

type HeardRow = { ord: number; t_start_seconds: number | null; t_end_seconds: number | null; overlap_seconds: number; gap_seconds: number; status: Heard['status']; text: string | null };

/** The segments the server has for a recording, kept current while it runs. */
function useHeard(itemId: string | null, nudge: number): Heard[] {
  const [heard, setHeard] = useState<{ id: string | null; rows: Heard[] }>({ id: null, rows: [] });
  const online = useOnline();

  useEffect(() => {
    if (!itemId || !online) return;
    let live = true;
    const read = async () => {
      const { data, error } = await supabase.from('recording_segments').select(HEARD_COLUMNS).eq('item_id', itemId).order('ord');
      if (!live || error) return;
      const rows = (data as HeardRow[]).map((row) => ({ ord: row.ord, t_start: Number(row.t_start_seconds ?? 0), t_end: Number(row.t_end_seconds ?? 0), overlap: Number(row.overlap_seconds), gap: Number(row.gap_seconds), status: row.status, text: row.text }));
      setHeard({ id: itemId, rows });
    };
    void read();
    const channel = supabase
      .channel(`recording:${itemId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'recording_segments', filter: `item_id=eq.${itemId}` }, () => void read())
      .subscribe();
    const timer = setInterval(() => void read(), HEARD_EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [itemId, online, nudge]);

  return heard.id === itemId ? heard.rows : [];
}

/**
 * The recorder as the screens see it (PRD 8): the engine's state, the transcript so far, and what
 * happens around a recording: sending it, the card after Stop, and picking up after a kill.
 */
export function RecorderProvider({ children }: { children: ReactNode }) {
  const userId = useAuth().session?.user.id;
  const capture = useCapture();
  const toast = useToast();
  const online = useOnline();
  const view = useSyncExternalStore(recorder.subscribe, recorder.view);
  const [told, setTold] = useState(0);

  // The engine and the uploader are registered once and read the latest of these.
  const latest = useRef({ capture, toast });
  useEffect(() => {
    latest.current = { capture, toast };
  });

  useEffect(() => {
    if (!userId) return;
    journals.open(userId);
    // A recording the app did not get to stop: every closed segment is kept and sent (PRD 8.2).
    for (const journal of journals.all()) {
      if (!journal.stopped && journal.id !== recorder.activeId()) journals.put(recover(journal, (file) => recordingFile(file).exists));
    }
    uploader.listen({
      onSaved: (journal, response) => latest.current.capture.recordingSaved(journal.id, response),
      onTold: () => setTold((count) => count + 1),
      onRejected: () => latest.current.toast.show({ text: 'Couldn’t save that recording.' }),
      onLimit: (journal, limit, kept) => {
        if (!kept) {
          // Capture limit board: nothing is saved, the sheet closes, the toast says why.
          if (recorder.activeId() === journal.id) void recorder.discard();
          else uploader.cancel(journal.id);
          latest.current.capture.recordingNotAdded(journal.id);
          latest.current.capture.dropRecording(journal.id);
          latest.current.capture.closeSheet();
          haptic('refused');
        }
        latest.current.toast.show({ ...startRefusal(limit), durationMs: LIMIT_TOAST_MS });
      },
      onDayLimit: (id) => {
        if (recorder.activeId() === id) void recorder.stop('day');
      },
    });
    recorder.listen({
      onStopped: (journal, reason) => {
        if (shouldDiscard(journal)) {
          // Nothing to add to the save it was recorded for.
          if (journal.joins) latest.current.capture.recordingNotAdded(journal.id);
          latest.current.capture.closeSheet();
          latest.current.toast.show({ text: NOTHING_RECORDED });
          return;
        }
        haptic('saved');
        // A voice note recorded to be added joins its save; any other recording gets the usual card.
        if (journal.joins) latest.current.capture.recordingAdded(journal.id, journal.joins, journal.capturedAt);
        else latest.current.capture.reviewRecording(journal.id);
        const stopped = stopToast(reason);
        if (stopped) latest.current.toast.show({ text: stopped, durationMs: 8000 });
      },
      onFailed: (id) => {
        latest.current.capture.recordingNotAdded(id);
        latest.current.capture.closeSheet();
        latest.current.toast.show({ text: 'Couldn’t start recording. Try again.' });
      },
    });
    uploader.flush();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') uploader.flush();
    });
    return () => {
      app.remove();
      uploader.listen(null);
      recorder.listen(null);
      // Signing out mid-recording ends it; what was recorded stays in that person's journal.
      void recorder.stop().finally(() => {
        if (journals.owner() === userId) journals.close();
      });
    };
  }, [userId]);

  // Back online: everything that waited goes up, in order.
  useEffect(() => {
    if (online) uploader.flush();
  }, [online]);

  const heard = useHeard(view?.id ?? null, told);
  const lines = view ? liveLines(heard, view.notes, view.attachments) : [];

  const api: RecorderApi = {
    view,
    lines,
    catching: view ? !view.paused && catchingUp(view.parts, heard) : false,
    start: (kind) => {
      if (!recorder.view()) {
        // From "Add to this save", a voice note is that save's from the start (M14). So is the
        // request that adds it: kept from now on, it is sent when the note has been, whether the
        // app lives to Stop or picks the note up after it was closed.
        const joins = kind === 'voice' && capture.adding ? capture.adding.id : null;
        recorder.start(kind, joins ? { joins } : {});
        const started = recorder.activeId();
        if (joins && started) capture.recordingJoins(started, joins, new Date().toISOString());
      }
      capture.setStep('record');
    },
    pause: () => recorder.pause(),
    resume: () => recorder.resume(),
    stop: () => void recorder.stop(),
    setTitle: (title) => recorder.setTitle(title),
    addNote: (text) => recorder.addNote(text),
    dismissNotice: () => recorder.dismissNotice(),
    canAttach: view !== null && journals.get(view.id)?.joins === undefined,
    clockNow: () => recorder.clock(),
    attach: (attachments, t, chosenFor) => {
      if (attachments.length === 0) return;
      // Read now, not when this was drawn: the choice can take a while (Photos, Files), and the
      // recording it was made for may have ended meanwhile, or another begun.
      const now = recorder.view();
      if (!now || attachTarget(now.id, chosenFor) === 'ended') {
        toast.show(ATTACH_ENDED);
        return;
      }
      const room = attachRoom({ attachments: [...now.attachments] });
      const taken = attachments.slice(0, room);
      if (taken.length > 0) {
        recorder.addAttachments(capture.attachToRecording(now.id, taken, t), t);
        haptic('saved');
      }
      if (taken.length < attachments.length) toast.show(ATTACH_FULL);
    },
  };

  return <RecorderContext value={api}>{children}</RecorderContext>;
}

/** The id of the recording being made, or null. Unlike `useRecorder().view` it changes only when a recording starts or ends. */
export function useRecordingId(): string | null {
  return useSyncExternalStore(recorder.subscribe, recorder.activeId);
}

export function useRecorder(): RecorderApi {
  const api = use(RecorderContext);
  if (!api) throw new Error('useRecorder must be used inside RecorderProvider');
  return api;
}
