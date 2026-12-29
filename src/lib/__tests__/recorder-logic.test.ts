import { fakeTranscript } from '@scribe/shared/fake-ai';
import { MAX_RECORDING_SECONDS } from '@scribe/shared/recording';
import { describe, expect, it } from 'vitest';

import {
  applyStep,
  catchingUp,
  clockOf,
  closedSeconds,
  closePart,
  isInterruption,
  isSynced,
  liveLines,
  lostSeconds,
  newJournal,
  nextStep,
  noticeFor,
  openPart,
  pillLabel,
  reachedLimit,
  recover,
  retryDelayMs,
  rowClock,
  shouldDiscard,
  shouldRotate,
  startRefusal,
  statusLabel,
  stopToast,
  type Heard,
  type Journal,
  type Timeline,
} from '@/lib/recorder/recorder-logic';

const ID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const journal = (over: Partial<Journal> = {}): Journal => ({
  ...newJournal({ id: ID, kind: 'record', title: 'Recording Dec 20', capturedAt: '2026-12-20T15:00:00.000Z', timezone: 'America/New_York' }),
  ...over,
});
/** Two closed minutes and a third one open. */
const threeParts = (): Timeline => {
  let parts = openPart([], 'a-0.m4a', 0);
  parts = openPart(parts, 'a-1.m4a', 60);
  parts = closePart(parts, 0, 61.03);
  parts = openPart(parts, 'a-2.m4a', 120);
  parts = closePart(parts, 1, 121.02);
  return parts;
};

describe('the timeline of segments', () => {
  it('numbers segments in order and knows how much each repeats the one before', () => {
    const parts = threeParts();
    expect(parts.map((part) => [part.ord, part.t_start, part.t_end])).toEqual([[0, 0, 61.03], [1, 60, 121.02], [2, 120, null]]);
    expect(parts[0].overlap).toBe(0);
    expect(parts[1].overlap).toBeCloseTo(1.03, 2);
    expect(parts[2].overlap).toBeCloseTo(1.02, 2);
  });

  it('has no overlap after a pause, when the earlier segment was closed first', () => {
    let parts = openPart([], 'a-0.m4a', 0);
    parts = closePart(parts, 0, 48.2);
    parts = openPart(parts, 'a-1.m4a', 48.2);
    expect(parts[1].overlap).toBe(0);
    expect(parts[1].gap).toBe(0);
  });

  it('keeps the length of an interruption with the segment that follows it', () => {
    let parts = openPart([], 'a-0.m4a', 0);
    parts = openPart(parts, 'a-1.m4a', 32, 125);
    parts = closePart(parts, 0, 32.4);
    expect(parts[1]).toMatchObject({ ord: 1, t_start: 32, gap: 125 });
  });

  it('reads the clock from the newest open segment, and from the last closed one while paused', () => {
    expect(clockOf(threeParts(), 12.5)).toBe(132.5);
    const paused = closePart(threeParts(), 2, 150);
    expect(clockOf(paused, 0)).toBe(150);
    expect(clockOf([], 0)).toBe(0);
    expect(closedSeconds(threeParts())).toBe(121.02);
    expect(closedSeconds([])).toBe(0);
  });

  it('starts the next segment once the open one is a minute long, and never a third at once', () => {
    const one = openPart([], 'a-0.m4a', 0);
    expect(shouldRotate(one, 59.9)).toBe(false);
    expect(shouldRotate(one, 60)).toBe(true);
    const two = openPart(one, 'a-1.m4a', 60);
    expect(shouldRotate(two, 125)).toBe(false);
    expect(shouldRotate(closePart(two, 0, 61), 125)).toBe(true);
    expect(shouldRotate([], 0)).toBe(false);
  });

  it('stops at six hours', () => {
    expect(reachedLimit(MAX_RECORDING_SECONDS - 1)).toBe(false);
    expect(reachedLimit(MAX_RECORDING_SECONDS)).toBe(true);
  });
});

describe('noticing an interruption', () => {
  it('is the time that passed without being recorded', () => {
    expect(lostSeconds({ openedAtMs: 1_000, nowMs: 31_000, recordedMs: 30_000 })).toBe(0);
    expect(lostSeconds({ openedAtMs: 1_000, nowMs: 156_000, recordedMs: 30_000 })).toBe(125);
    expect(lostSeconds({ openedAtMs: 1_000, nowMs: 30_000, recordedMs: 30_000 })).toBe(0);
  });

  it('ignores the small drift of a busy phone', () => {
    expect(isInterruption(0.8)).toBe(false);
    expect(isInterruption(3)).toBe(true);
  });
});

describe('the four notices', () => {
  it('say what the boards say', () => {
    expect(noticeFor({ type: 'foreground', awaySeconds: 40 }, {})).toEqual({ kind: 'bg', text: 'Still recording. Scribe keeps listening in the background.' });
    expect(noticeFor({ type: 'interruption', at: 1930 }, {})).toEqual({ kind: 'call', text: 'Paused for a call at 32:10. Recording again.' });
    expect(noticeFor({ type: 'offline' }, {})).toEqual({ kind: 'signal', text: 'No signal. Saving on this iPhone, will catch up.' });
    expect(noticeFor({ type: 'battery', level: 0.2, charging: false }, {})).toEqual({ kind: 'battery', text: '20% battery left.' });
  });

  it('show the background and battery notices once per recording', () => {
    expect(noticeFor({ type: 'foreground', awaySeconds: 40 }, { bg: true })).toBeNull();
    expect(noticeFor({ type: 'foreground', awaySeconds: 1 }, {})).toBeNull();
    expect(noticeFor({ type: 'battery', level: 0.12, charging: false }, { battery: true })).toBeNull();
    expect(noticeFor({ type: 'battery', level: 0.5, charging: false }, {})).toBeNull();
    expect(noticeFor({ type: 'battery', level: 0.1, charging: true }, {})).toBeNull();
    // A second call is a second notice.
    expect(noticeFor({ type: 'interruption', at: 3000 }, { call: true })?.kind).toBe('call');
  });

  it('warn once about storage and, after 30 minutes, about battery use', () => {
    expect(noticeFor({ type: 'storage', freeBytes: 150 * 1024 * 1024 }, {})?.kind).toBe('storage');
    expect(noticeFor({ type: 'storage', freeBytes: 150 * 1024 * 1024 }, { storage: true })).toBeNull();
    expect(noticeFor({ type: 'storage', freeBytes: 5 * 1024 * 1024 * 1024 }, {})).toBeNull();
    expect(noticeFor({ type: 'clock', seconds: 1799 }, {})).toBeNull();
    expect(noticeFor({ type: 'clock', seconds: 1800 }, {})?.kind).toBe('cost');
    expect(noticeFor({ type: 'clock', seconds: 2400 }, { cost: true })).toBeNull();
  });
});

describe('what the recorder, the pill and the row say', () => {
  it('follows the boards', () => {
    expect(statusLabel(false)).toBe('Live');
    expect(statusLabel(true)).toBe('Paused');
    expect(pillLabel(false, 2892)).toBe('48:12');
    expect(pillLabel(true, 2892)).toBe('Paused 48:12');
    expect(rowClock(false, 4360)).toBe('1:12:40');
    expect(rowClock(true, 2892)).toBe('Paused · 48:12');
  });
});

describe('transcript so far', () => {
  const heard = (ord: number, over: Partial<Heard> = {}): Heard => ({ ord, t_start: ord * 60, t_end: ord * 60 + 61, overlap: ord === 0 ? 0 : 1, gap: 0, status: 'done', text: fakeTranscript(ord, ord === 0 ? 0 : 1), ...over });

  it('grows a minute at a time, with typed notes in place', () => {
    const lines = liveLines([heard(0), heard(1)], [{ id: 'n1', t: 75, text: 'Ask about the midterm' }, { id: 'n2', t: 5000, text: 'Later note' }]);
    expect(lines[0]).toMatchObject({ t: 0, note: false });
    expect(lines[0].text.startsWith('Part 1.')).toBe(true);
    const at = lines.findIndex((line) => line.note);
    expect(lines[at]).toMatchObject({ t: 75, text: 'Ask about the midterm', note: true, key: 'n1' });
    expect(lines[at - 1].t).toBeLessThanOrEqual(75);
    // A note typed after the last transcribed minute still shows, at the end.
    expect(lines.at(-1)).toMatchObject({ text: 'Later note', note: true });
    expect(new Set(lines.map((line) => line.key)).size).toBe(lines.length);
  });

  it('leaves out a segment that is not transcribed yet', () => {
    const lines = liveLines([heard(0), heard(1, { status: 'transcribing', text: null })], []);
    expect(lines.every((line) => line.t < 60)).toBe(true);
  });

  it('says it is catching up while a closed segment has no text', () => {
    const parts = threeParts();
    expect(catchingUp(parts, [heard(0)])).toBe(true);
    expect(catchingUp(parts, [heard(0), heard(1)])).toBe(false);
    expect(catchingUp(parts, [heard(0), heard(1, { status: 'failed', text: null })])).toBe(false);
    expect(catchingUp(openPart([], 'a-0.m4a', 0), [])).toBe(false);
  });
});

describe('sending a recording to the server', () => {
  const run = (start: Journal, limit = 50) => {
    const steps: string[] = [];
    let state = start;
    for (let step = nextStep(state); step && steps.length < limit; step = nextStep(state)) {
      steps.push('ord' in step ? `${step.kind} ${step.ord}` : 'id' in step ? `${step.kind} ${step.id}` : step.kind);
      state = applyStep(state, step);
    }
    return { steps, state };
  };

  it('opens the recording first, then each closed segment in order: upload, then tell', () => {
    const { steps, state } = run(journal({ parts: threeParts() }));
    expect(steps).toEqual(['start', 'upload 0', 'tell 0', 'upload 1', 'tell 1']);
    // The third segment is still open and the recording is still running: nothing more to send.
    expect(isSynced(state)).toBe(false);
    expect(nextStep(state)).toBeNull();
  });

  it('sends typed notes once the recording exists', () => {
    const { steps } = run(journal({ parts: openPart([], 'a-0.m4a', 0), notes: [{ id: 'n1', t: 12, text: 'First' }] }));
    expect(steps).toEqual(['start', 'note n1']);
  });

  it('sends Stop last, after every segment and note', () => {
    const parts = closePart(threeParts(), 2, 150);
    const { steps, state } = run(journal({ parts, notes: [{ id: 'n1', t: 12, text: 'First' }], stopped: { duration: 150, recovered: false } }));
    expect(steps).toEqual(['start', 'note n1', 'upload 0', 'tell 0', 'upload 1', 'tell 1', 'upload 2', 'tell 2', 'stop']);
    expect(isSynced(state)).toBe(true);
  });

  it('picks up where it left off', () => {
    const parts = closePart(threeParts(), 2, 150);
    const half = journal({ parts, stopped: { duration: 150, recovered: false }, sync: { started: true, uploaded: [0, 1], told: [0], notes: [], stopped: false, attempts: 2 } });
    expect(run(half).steps).toEqual(['tell 1', 'upload 2', 'tell 2', 'stop']);
  });

  it('throws away a recording that was stopped before it held anything', () => {
    expect(shouldDiscard(journal({ parts: closePart(openPart([], 'a-0.m4a', 0), 0, 0.4), stopped: { duration: 0.4, recovered: false } }))).toBe(true);
    expect(shouldDiscard(journal({ parts: [], stopped: { duration: 0, recovered: false } }))).toBe(true);
    expect(shouldDiscard(journal({ parts: closePart(openPart([], 'a-0.m4a', 0), 0, 4), stopped: { duration: 4, recovered: false } }))).toBe(false);
    expect(shouldDiscard(journal({ parts: openPart([], 'a-0.m4a', 0) }))).toBe(false);
  });

  it('waits longer after each failure, up to half a minute', () => {
    expect(retryDelayMs(0)).toBe(1000);
    expect(retryDelayMs(1)).toBe(2000);
    expect(retryDelayMs(3)).toBe(8000);
    expect(retryDelayMs(12)).toBe(30_000);
  });
});

describe('after the app was killed', () => {
  it('keeps every closed segment and loses only the open one', () => {
    const before = journal({ parts: threeParts(), notes: [{ id: 'n1', t: 12, text: 'First' }], sync: { started: true, uploaded: [0], told: [0], notes: ['n1'], stopped: false, attempts: 0 } });
    const after = recover(before, (file) => file !== 'a-2.m4a');
    expect(after.parts.map((part) => part.ord)).toEqual([0, 1]);
    expect(after.stopped).toEqual({ duration: 121.02, recovered: true });
    expect(nextStep(after)).toEqual({ kind: 'upload', ord: 1 });
  });

  it('drops a closed segment whose file is gone and was never uploaded, but keeps one already uploaded', () => {
    const before = journal({ parts: closePart(threeParts(), 2, 150), sync: { started: true, uploaded: [0], told: [0], notes: [], stopped: false, attempts: 0 } });
    const after = recover(before, (file) => file === 'a-2.m4a');
    expect(after.parts.map((part) => part.ord)).toEqual([0, 2]);
    expect(after.stopped).toEqual({ duration: 150, recovered: true });
  });

  it('leaves a recording that had already been stopped as it was', () => {
    const stopped = journal({ parts: closePart(threeParts(), 2, 150), stopped: { duration: 150, recovered: false } });
    expect(recover(stopped, () => true).stopped).toEqual({ duration: 150, recovered: false });
  });
});

describe('the day’s limit for recording (PRD 14)', () => {
  it('says why a recording stopped itself', () => {
    expect(stopToast('stop')).toBeNull();
    expect(stopToast('limit')).toBe('Stopped at 6 hours, the longest one recording can be.');
    expect(stopToast('day')).toBe('Stopped at 8 hours, today’s limit for recording.');
  });

  it('says why one cannot start, in the words of the capture limit', () => {
    expect(startRefusal('recording')).toEqual({ text: 'That’s today’s limit for recording.', sub: 'It resets at midnight.' });
    expect(startRefusal('captures')).toEqual({ text: 'That’s today’s limit for captures.', sub: 'It resets at midnight.' });
  });
});
