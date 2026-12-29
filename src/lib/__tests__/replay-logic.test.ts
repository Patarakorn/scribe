import { fileMeta } from '@scribe/shared/files';
import { gapLine, MISSING_LINE } from '@scribe/shared/recording';
import { describe, expect, it } from 'vitest';

import { SOURCES, type CaptureStep } from '@/lib/capture-logic';
import { rowKind } from '@/lib/library-logic';
import {
  audioState,
  barClock,
  deleteLabel,
  locate,
  nextClip,
  RETRANSCRIBE_TOAST,
  recoveredLabel,
  TRANSCRIPT_ONLY,
  totalSeconds,
  type Clip,
} from '@/lib/replay-logic';
import { transcriptRows } from '@/lib/transcript-logic';

const TZ = 'America/New_York';

const clip = (ord: number, t_start: number, t_end: number, over: Partial<Clip> = {}): Clip => ({ ord, t_start, t_end, overlap: ord === 0 ? 0 : 1, path: `u/i/seg-${String(ord).padStart(4, '0')}.m4a`, ...over });
// Three one-minute segments, each starting a second before the one before it ends.
const CLIPS = [clip(0, 0, 61), clip(1, 60, 121), clip(2, 120, 150.4)];

describe('finding the audio for a moment', () => {
  it('is the segment that holds it, and how far into it', () => {
    expect(locate(CLIPS, 0)).toEqual({ index: 0, offset: 0 });
    expect(locate(CLIPS, 42.5)).toEqual({ index: 0, offset: 42.5 });
    expect(locate(CLIPS, 134)).toEqual({ index: 2, offset: 14 });
  });

  it('in an overlap is the later segment, so nothing is heard twice', () => {
    expect(locate(CLIPS, 60.5)).toEqual({ index: 1, offset: 0.5 });
  });

  it('past the end is the end, and before the start is the start', () => {
    expect(locate(CLIPS, 999)).toEqual({ index: 2, offset: 30.4 });
    expect(locate(CLIPS, -3)).toEqual({ index: 0, offset: 0 });
  });

  it('in a gap, or in a segment whose audio is missing, is the next audio there is', () => {
    const gappy = [clip(0, 0, 61), clip(1, 60, 121, { path: null }), clip(2, 300, 361, { overlap: 0 })];
    expect(locate(gappy, 90)).toEqual({ index: 2, offset: 0 });
    expect(locate(gappy, 200)).toEqual({ index: 2, offset: 0 });
    expect(locate(gappy, 310)).toEqual({ index: 2, offset: 10 });
  });

  it('is nothing when there is no audio', () => {
    expect(locate([], 10)).toBeNull();
    expect(locate([clip(0, 0, 61, { path: null })], 10)).toBeNull();
  });

  it('reads segments in order whatever order they arrive in', () => {
    expect(locate([CLIPS[2], CLIPS[0], CLIPS[1]], 134)).toEqual({ index: 2, offset: 14 });
  });
});

describe('playing on from one segment to the next', () => {
  it('starts the next one after the part already heard', () => {
    expect(nextClip(CLIPS, 0)).toEqual({ index: 1, offset: 1 });
    expect(nextClip(CLIPS, 1)).toEqual({ index: 2, offset: 1 });
  });

  it('stops after the last one', () => {
    expect(nextClip(CLIPS, 2)).toBeNull();
  });

  it('steps over a segment with no audio', () => {
    const gappy = [clip(0, 0, 61), clip(1, 60, 121, { path: null }), clip(2, 120, 181)];
    expect(nextClip(gappy, 0)).toEqual({ index: 2, offset: 0 });
  });

  it('knows how long the recording is', () => {
    expect(totalSeconds(CLIPS, null)).toBe(150);
    expect(totalSeconds(CLIPS, 152)).toBe(152);
    expect(totalSeconds([], null)).toBe(0);
  });
});

describe('the audio bar', () => {
  const now = new Date('2026-12-22T15:00:00.000Z');

  it('has audio for seven days, then only the transcript', () => {
    expect(audioState({ type: 'recording', audio_delete_after: '2026-12-27T15:00:00.000Z', audio_deleted_at: null }, true, now)).toBe('kept');
    expect(audioState({ type: 'recording', audio_delete_after: '2026-12-21T15:00:00.000Z', audio_deleted_at: null }, true, now)).toBe('gone');
    expect(audioState({ type: 'recording', audio_delete_after: '2026-12-27T15:00:00.000Z', audio_deleted_at: '2026-12-22T03:00:00.000Z' }, false, now)).toBe('gone');
    // Kept on paper, but no segment has a file: nothing to play.
    expect(audioState({ type: 'recording', audio_delete_after: '2026-12-27T15:00:00.000Z', audio_deleted_at: null }, false, now)).toBe('gone');
  });

  it('is not shown for a video', () => {
    expect(audioState({ type: 'video', audio_delete_after: null, audio_deleted_at: null }, false, now)).toBe('none');
  });

  it('says the day the audio goes, as on the board', () => {
    expect(deleteLabel('2026-12-27T15:00:00.000Z', TZ)).toBe('Audio is deleted on Dec 27');
    expect(TRANSCRIPT_ONLY).toBe('Transcript only');
    expect(RETRANSCRIBE_TOAST).toBe('Transcribing again. This takes a few minutes.');
  });

  it('shows where the player is and how long the recording runs', () => {
    expect(barClock(0, 2892)).toBe('0:00 / 48:12');
    expect(barClock(134.6, 2892)).toBe('2:14 / 48:12');
    expect(barClock(4360, 7800)).toBe('1:12:40 / 2:10:00');
  });

  it('says how far a recovered recording got', () => {
    expect(recoveredLabel(4360)).toBe('Recovered up to 1:12:40.');
    expect(recoveredLabel(180)).toBe('Recovered up to 3:00.');
    expect(recoveredLabel(null)).toBeNull();
    expect(recoveredLabel(0)).toBeNull();
  });
});

describe('the lines of a recording, with the typed notes in place', () => {
  const lines = [
    { t: 0, text: 'Good morning. Today is dynamic programming.' },
    { t: 31, text: 'First we define the subproblem.' },
    { t: 60, text: gapLine(125) },
    { t: 60, text: 'Back to the recurrence.' },
    { t: 120, text: MISSING_LINE },
    { t: 180, text: 'That is all for today.' },
  ];
  const notes = [
    { id: 'n2', t_seconds: 150, text: 'Exam covers this' },
    { id: 'n1', t_seconds: 31, text: 'Ask about the midterm' },
    { id: 'n3', t_seconds: 9000, text: 'Typed at the very end' },
  ];

  it('puts each note after what was being said when it was typed', () => {
    const rows = transcriptRows(lines, notes);
    expect(rows.map((row) => `${row.kind} ${row.t}`)).toEqual(['said 0', 'said 31', 'note 31', 'gap 60', 'said 60', 'gap 120', 'note 150', 'said 180', 'note 9000']);
    expect(rows[2]).toEqual({ key: 'note-n1', kind: 'note', t: 31, text: 'Ask about the midterm', line: -1 });
  });

  it('keeps each spoken line’s place among the lines, for search and the player', () => {
    const rows = transcriptRows(lines, notes);
    expect(rows.filter((row) => row.kind !== 'note').map((row) => row.line)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it('is just the lines when nothing was typed', () => {
    expect(transcriptRows(lines.slice(0, 2), [])).toEqual([
      { key: 'line-0', kind: 'said', t: 0, text: lines[0].text, line: 0 },
      { key: 'line-1', kind: 'said', t: 31, text: lines[1].text, line: 1 },
    ]);
  });
});

describe('a recording in the lists', () => {
  it('has its own row while it is being made', () => {
    expect(rowKind({ status: 'recording' }, false)).toBe('recording');
    expect(rowKind({ status: 'queued' }, false)).toBe('reading');
    expect(rowKind({ status: 'ready' }, false)).toBe('ready');
  });

  it('shows its length in Files, as on the board', () => {
    const item = { type: 'recording' as const, captured_at: '2026-12-20T15:00:00.000Z', duration_seconds: 2892 };
    expect(fileMeta(item, ['School'], TZ)).toBe('Recording · Dec 20 · 48 min · in School');
    expect(fileMeta({ ...item, duration_seconds: 7800 }, [], TZ)).toBe('Recording · Dec 20 · 2 h 10 min');
    expect(fileMeta({ ...item, duration_seconds: null }, [], TZ)).toBe('Recording · Dec 20');
    expect(fileMeta({ type: 'note', captured_at: item.captured_at }, ['School'], TZ)).toBe('Note · Dec 20 · in School');
  });
});

describe('the two recorders on the capture sheet', () => {
  it('are open: all eight tiles work', () => {
    expect(SOURCES.every((source) => source.available)).toBe(true);
    const step: CaptureStep = 'record';
    expect(step).toBe('record');
  });
});

describe('keeping the original audio (M10)', () => {
  const ended = new Date('2026-12-21T15:00:00.000Z');
  it('sets no date unless the person turned keeping off', async () => {
    const { audioDeleteAfterFor } = await import('@scribe/shared/recording');
    expect(audioDeleteAfterFor(ended, undefined)).toBeNull();
    expect(audioDeleteAfterFor(ended, {})).toBeNull();
    expect(audioDeleteAfterFor(ended, { keep_audio: true })).toBeNull();
    expect(audioDeleteAfterFor(ended, { keep_audio: false })).toBe('2026-12-28T15:00:00.000Z');
  });
  it('counts audio with no date as kept', () => {
    expect(audioState({ type: 'recording', audio_delete_after: null, audio_deleted_at: null }, true, ended)).toBe('kept');
  });
});
