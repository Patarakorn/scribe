import { describe, expect, it } from 'vitest';

import { CaptureRequest } from '../src/capture';
import { fakeTranscript, fakeTriageRaw } from '../src/fake-ai';
import { executionName, JobMessage } from '../src/jobs';
import { parseTimedText } from '../src/links';
import {
  AUDIO_KEEP_DAYS,
  audioDeleteAfter,
  audioPath,
  defaultRecordingTitle,
  gapLine,
  isGapLine,
  lastSentence,
  lengthLabel,
  MAX_RECORDING_SECONDS,
  MAX_SEGMENT_SECONDS,
  MISSING_LINE,
  recordingRawText,
  SEGMENT_SECONDS,
  stitchSegments,
  transcriptWindows,
  trimOverlap,
  type SegmentText,
} from '../src/recording';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';

const segment = (ord: number, text: string | null, over: Partial<SegmentText> = {}): SegmentText => ({
  ord,
  t_start: ord * 60,
  t_end: ord * 60 + 61,
  overlap: ord === 0 ? 0 : 1,
  gap: 0,
  text,
  ...over,
});

describe('recording limits and names', () => {
  it('cuts every 60 seconds and stops at 6 hours', () => {
    expect(SEGMENT_SECONDS).toBe(60);
    expect(MAX_RECORDING_SECONDS).toBe(6 * 60 * 60);
    expect(MAX_SEGMENT_SECONDS).toBeGreaterThan(SEGMENT_SECONDS);
  });

  it('keeps every segment under the owner’s folder, in order', () => {
    expect(audioPath(USER, ITEM, 0)).toBe(`${USER}/${ITEM}/seg-0000.m4a`);
    expect(audioPath(USER, ITEM, 127)).toBe(`${USER}/${ITEM}/seg-0127.m4a`);
  });

  it('keeps audio for 7 days after the recording ends', () => {
    expect(AUDIO_KEEP_DAYS).toBe(7);
    expect(audioDeleteAfter(new Date('2026-12-20T15:00:00.000Z'))).toBe('2026-12-27T15:00:00.000Z');
  });

  it('names a recording and a voice note by the day, as the design does', () => {
    const at = new Date('2026-12-20T15:00:00.000Z');
    expect(defaultRecordingTitle('record', at, 'America/New_York')).toBe('Recording Dec 20');
    expect(defaultRecordingTitle('voice', at, 'America/New_York')).toBe('Voice note, Dec 20');
    // Late evening in Tokyo is already the next day.
    expect(defaultRecordingTitle('record', at, 'Asia/Tokyo')).toBe('Recording Dec 21');
  });

  it('writes a length the way a row shows it', () => {
    expect(lengthLabel(20)).toBe('20 sec');
    expect(lengthLabel(48 * 60 + 12)).toBe('48 min');
    expect(lengthLabel(2 * 3600 + 10 * 60)).toBe('2 h 10 min');
    expect(lengthLabel(3 * 3600)).toBe('3 h');
  });
});

describe('trimOverlap', () => {
  it('removes the words the next segment repeats from the end of the one before', () => {
    expect(trimOverlap('We fill the table row by row.', 'row by row. Then we read the answer.')).toBe('Then we read the answer.');
  });

  it('ignores capitals and punctuation when it compares', () => {
    expect(trimOverlap('thirty nine, forty', 'Forty. Forty one, forty two')).toBe('Forty one, forty two');
  });

  it('takes the longest repeat, so a phrase said twice is not cut short', () => {
    expect(trimOverlap('one two one two', 'one two three')).toBe('three');
  });

  it('copes with a word cut in half at the end of the earlier segment', () => {
    expect(trimOverlap('the cost of each sub prob', 'of each subproblem is constant.')).toBe('subproblem is constant.');
  });

  it('leaves the text alone when nothing repeats', () => {
    expect(trimOverlap('We stop here.', 'Next week is the midterm.')).toBe('Next week is the midterm.');
    expect(trimOverlap('', 'Next week.')).toBe('Next week.');
  });
});

describe('lastSentence', () => {
  it('is the context handed to the next segment’s transcription', () => {
    expect(lastSentence('First point. Second point is longer. And the third')).toBe('And the third');
    expect(lastSentence('One. Two.')).toBe('Two.');
    expect(lastSentence('')).toBe('');
    expect(lastSentence('x'.repeat(500)).length).toBeLessThanOrEqual(200);
  });
});

describe('stitchSegments', () => {
  it('makes timed lines in order, each sentence once', () => {
    const lines = stitchSegments([
      segment(1, 'row by row. Then we read the answer from the last cell.'),
      segment(0, 'Today is dynamic programming. We fill the table row by row.'),
    ]);
    expect(lines.map((line) => line.text).join(' ')).toBe('Today is dynamic programming. We fill the table row by row. Then we read the answer from the last cell.');
    expect(lines[0].t).toBe(0);
    expect(lines.at(-1)!.t).toBeGreaterThanOrEqual(60);
    expect(lines.map((line) => line.t)).toEqual([...lines.map((line) => line.t)].sort((a, b) => a - b));
  });

  it('spreads the sentences of a segment over its minute', () => {
    const lines = stitchSegments([segment(0, 'Alpha is first. '.repeat(20).trim(), { t_end: 60 })]);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines[0].t).toBe(0);
    expect(lines.at(-1)!.t).toBeGreaterThan(20);
    expect(lines.at(-1)!.t).toBeLessThan(60);
  });

  it('removes nothing when a segment did not overlap the one before (after a pause)', () => {
    const lines = stitchSegments([segment(0, 'We stop at the table.'), segment(1, 'The table is empty at first.', { overlap: 0 })]);
    expect(lines.map((line) => line.text).join(' ')).toBe('We stop at the table. The table is empty at first.');
  });

  it('marks an interruption where it happened', () => {
    const lines = stitchSegments([segment(0, 'Before the call.', { t_end: 32 }), segment(1, 'After the call.', { t_start: 32, t_end: 80, overlap: 0, gap: 125 })]);
    expect(lines.map((line) => line.text)).toEqual(['Before the call.', gapLine(125), 'After the call.']);
    expect(lines[1].t).toBe(32);
    expect(isGapLine(lines[1].text)).toBe(true);
    expect(isGapLine('After the call.')).toBe(false);
    expect(gapLine(125)).toBe('Recording was interrupted here for 2 min.');
    expect(gapLine(40)).toBe('Recording was interrupted here for 40 sec.');
  });

  it('says so where a segment could not be transcribed, and skips silence', () => {
    const lines = stitchSegments([segment(0, 'Start.'), segment(1, null), segment(2, '   '), segment(3, 'End.', { overlap: 0 })]);
    expect(lines.map((line) => line.text)).toEqual(['Start.', MISSING_LINE, 'End.']);
    expect(lines[1].t).toBe(60);
  });

  it('is stored in the same timed format a video transcript uses', () => {
    const lines = stitchSegments([segment(0, 'Start here.'), segment(1, 'here. And go on.')]);
    const raw = recordingRawText(lines);
    expect(raw.startsWith('Transcript:\n[0:00] Start here.')).toBe(true);
    expect(parseTimedText(raw)).toEqual(lines);
    expect(recordingRawText([])).toBe('');
  });

  it('gives every number of a spoken count once across 120 segments', () => {
    // Each segment says ten numbers; with a one-second overlap the next one hears the last number again.
    const words = (from: number) => Array.from({ length: 10 }, (_, index) => `number ${from + index}.`).join(' ');
    const segments = Array.from({ length: 120 }, (_, ord) => segment(ord, ord === 0 ? words(0) : `number ${ord * 10 - 1}. ${words(ord * 10)}`));
    const said = stitchSegments(segments).map((line) => line.text).join(' ').match(/number \d+\./g)!;
    expect(said).toHaveLength(1200);
    expect(new Set(said).size).toBe(1200);
  });
});

describe('transcriptWindows', () => {
  it('cuts a long transcript into windows of whole lines, in order', () => {
    const lines = Array.from({ length: 400 }, (_, index) => ({ t: index * 18, text: `Sentence ${index} of the lecture, which goes on for a while about one idea.` }));
    const windows = transcriptWindows(lines, 6000);
    expect(windows.length).toBeGreaterThan(3);
    expect(windows.flat()).toEqual(lines);
    for (const window of windows) expect(window.map((line) => line.text).join('\n').length).toBeLessThanOrEqual(6000);
  });

  it('keeps a short transcript whole', () => {
    const lines = [{ t: 0, text: 'Short.' }];
    expect(transcriptWindows(lines, 6000)).toEqual([lines]);
    expect(transcriptWindows([], 6000)).toEqual([]);
  });
});

describe('the stand-in transcription', () => {
  it('says something different for every segment, and the same every time', () => {
    expect(fakeTranscript(0)).toBe(fakeTranscript(0));
    expect(fakeTranscript(0)).not.toBe(fakeTranscript(1));
    expect(fakeTranscript(0)).toMatch(/^Part 1\./);
  });

  it('repeats the end of the segment before when the audio overlapped, as a real one would', () => {
    const first = fakeTranscript(0);
    const second = fakeTranscript(1, 1);
    expect(second).not.toBe(fakeTranscript(1));
    const lines = stitchSegments([segment(0, first), segment(1, second)]);
    expect(lines.map((line) => line.text).join(' ')).toBe(`${first} ${fakeTranscript(1)}`);
  });

  it('is filed under School by its first minute', () => {
    const areas = [{ id: 'a', name: 'Fun', emoji: '🎈' }, { id: 'b', name: 'School', emoji: '🎓' }];
    const raw = fakeTriageRaw({ type: 'recording', text: `Recording Dec 20\n${fakeTranscript(0)}`, areas, today: '2026-12-20' }) as { areas: { key: string; confidence: number }[] };
    expect(raw.areas[0]).toMatchObject({ key: 'a2' });
    expect(raw.areas[0].confidence).toBeGreaterThanOrEqual(0.6);
  });
});

describe('the recording requests to capture', () => {
  const start = { action: 'record_start', id: ITEM, captured_at: '2026-12-20T15:00:00.000Z', timezone: 'America/New_York', title: 'Recording Dec 20' };
  const part = { action: 'segment', id: ITEM, ord: 0, t_start: 0, t_end: 61.03, overlap: 0, gap: 0 };
  const stop = { action: 'record_stop', id: ITEM, duration_seconds: 2892.4, title: 'CS 124 Lecture 14', title_edited: true };

  it('accepts a start with a title', () => {
    expect(CaptureRequest.safeParse(start).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...start, title_edited: true }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...start, title: '  ' }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...start, title: 'x'.repeat(200) }).success).toBe(false);
  });

  it('accepts a segment with its times, and refuses impossible ones', () => {
    expect(CaptureRequest.safeParse(part).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...part, ord: 3, t_start: 180.2, t_end: 241.3, overlap: 1.04, gap: 125 }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...part, ord: -1 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...part, ord: 1.5 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...part, t_end: 0 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...part, t_end: MAX_SEGMENT_SECONDS + 1 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...part, t_start: MAX_RECORDING_SECONDS + 600, t_end: MAX_RECORDING_SECONDS + 630 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...part, overlap: 30 }).success).toBe(false);
    // A path is never taken from the phone: the server works it out.
    expect(CaptureRequest.parse({ ...part, audio_path: `${USER}/x/seg-0000.m4a` })).not.toHaveProperty('audio_path');
  });

  it('accepts a stop, also one made after a crash', () => {
    expect(CaptureRequest.safeParse(stop).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...stop, recovered: true }).success).toBe(true);
    expect(CaptureRequest.safeParse({ ...stop, duration_seconds: MAX_RECORDING_SECONDS + 600 }).success).toBe(false);
    expect(CaptureRequest.safeParse({ ...stop, duration_seconds: -1 }).success).toBe(false);
  });

  it('accepts Transcribe again with just the id', () => {
    expect(CaptureRequest.safeParse({ action: 'retranscribe', id: ITEM }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'retranscribe' }).success).toBe(false);
  });
});

describe('the recording jobs', () => {
  it('carries one segment of one recording of one person', () => {
    const job = { v: 1, kind: 'segment', job_id: JOB, item_id: ITEM, user_id: USER, ord: 12 };
    expect(JobMessage.parse(job)).toEqual(job);
    expect(JobMessage.safeParse({ ...job, ord: -1 }).success).toBe(false);
    expect(JobMessage.safeParse({ ...job, ord: undefined }).success).toBe(false);
    expect(executionName(JobMessage.parse(job))).toBe(`segment-${JOB}`);
  });

  it('carries Transcribe again', () => {
    const job = { v: 1, kind: 'retranscribe', job_id: JOB, item_id: ITEM, user_id: USER };
    expect(JobMessage.parse(job)).toEqual(job);
    expect(JobMessage.safeParse({ v: 1, kind: 'retranscribe', job_id: JOB, item_id: ITEM }).success).toBe(false);
  });
});
