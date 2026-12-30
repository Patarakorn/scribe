// M14 on the phone, part 2: attaching to a recording while it is being made. What the recorder
// offers, the second an attachment is given, how it shows in "Transcript so far", the request it
// becomes, and that Stop never waits for it.
import { CaptureRequest } from '@scribe/shared/capture';
import { fakeTranscript } from '@scribe/shared/fake-ai';
import { MAX_GUIDE_PAGES } from '@scribe/shared/mixed';
import { describe, expect, it } from 'vitest';

import { addHeld, addRequest, attachAdd, refusedAttachMessage } from '@/lib/adds-logic';
import {
  ATTACH_CAMERA,
  ATTACH_FULL,
  attachChoices,
  attachmentLabel,
  attachRoom,
  closePart,
  liveLines,
  newJournal,
  nextStep,
  openPart,
  withAttachments,
  type Heard,
  type Journal,
} from '@/lib/recorder/recorder-logic';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const AT = '2026-12-30T15:00:00.000Z';
const journal = (over: Partial<Journal> = {}): Journal => ({ ...newJournal({ id: id(1), kind: 'record', title: 'Lecture 14', capturedAt: AT, timezone: 'UTC' }), ...over });
const heard = (ord: number): Heard => ({ ord, t_start: ord * 60, t_end: ord * 60 + 61, overlap: ord === 0 ? 0 : 1, gap: 0, status: 'done', text: fakeTranscript(ord, ord === 0 ? 0 : 1) });

describe('what the recorder offers to attach', () => {
  it('a photo taken now, photos chosen, or a PDF', () => {
    expect(attachChoices(true)).toEqual([
      { key: 'camera', label: 'Take photo', icon: 'camera' },
      { key: 'photos', label: 'Choose photos', icon: 'photo' },
      { key: 'files', label: 'Choose a PDF', icon: 'file' },
    ]);
  });

  it('only what is chosen when the camera is switched off, and the camera is on as built', () => {
    expect(attachChoices(false).map((choice) => choice.key)).toEqual(['photos', 'files']);
    expect(ATTACH_CAMERA).toBe(true);
  });
});

describe('an attachment in the journal', () => {
  it('is kept with the whole second it was attached at, after the ones before it', () => {
    const first = withAttachments(journal(), [{ id: id(2), kind: 'photo' }], 754.6);
    expect(first.attachments).toEqual([{ id: id(2), kind: 'photo', t: 754 }]);
    const second = withAttachments(first, [{ id: id(3), kind: 'document' }, { id: id(4), kind: 'screenshot' }], 800);
    expect(second.attachments?.map((entry) => [entry.id, entry.t])).toEqual([[id(2), 754], [id(3), 800], [id(4), 800]]);
    expect(withAttachments(journal(), [{ id: id(2), kind: 'photo' }], -3).attachments?.[0].t).toBe(0);
  });

  it('survives the journal being stored and read again', () => {
    const kept = JSON.parse(JSON.stringify(withAttachments(journal(), [{ id: id(2), kind: 'photo' }], 42))) as Journal;
    expect(kept.attachments).toEqual([{ id: id(2), kind: 'photo', t: 42 }]);
    // A journal written before attachments existed has none.
    expect(attachRoom(journal())).toBe(MAX_GUIDE_PAGES);
  });

  it('a recording holds twenty, and says so when it is full', () => {
    const full = withAttachments(journal(), Array.from({ length: 18 }, (_, n) => ({ id: id(n + 10), kind: 'photo' as const })), 5);
    expect(attachRoom(full)).toBe(2);
    expect(attachRoom(withAttachments(full, [{ id: id(40), kind: 'photo' }, { id: id(41), kind: 'photo' }], 9))).toBe(0);
    expect(ATTACH_FULL).toEqual({ text: 'This recording is full', sub: `A recording holds ${MAX_GUIDE_PAGES} attachments` });
  });

  it('never holds Stop back: the recording is sent as if nothing was attached', () => {
    let parts = openPart([], 'a-0.m4a', 0);
    parts = closePart(parts, 0, 48);
    const stopped = journal({ parts, stopped: { duration: 48, recovered: false }, sync: { started: true, uploaded: [0], told: [0], notes: [], stopped: false, attempts: 0 } });
    expect(nextStep(withAttachments(stopped, [{ id: id(2), kind: 'photo' }], 12))).toEqual({ kind: 'stop' });
  });
});

describe('transcript so far, with attachments', () => {
  it('names each by what it is and its time: "Photo · 12:40"', () => {
    expect(attachmentLabel('photo', 760)).toBe('Photo · 12:40');
    expect(attachmentLabel('document', 185)).toBe('PDF · 3:05');
    expect(attachmentLabel('screenshot', 5)).toBe('Screenshot · 0:05');
  });

  it('shows one after what was said by then, and one attached past the last transcribed minute at the end', () => {
    const lines = liveLines([heard(0), heard(1)], [{ id: 'n1', t: 75, text: 'Ask about the midterm' }], [{ id: id(2), kind: 'photo', t: 75 }, { id: id(3), kind: 'document', t: 5000 }]);
    const at = lines.findIndex((line) => line.key === id(2));
    expect(lines[at]).toMatchObject({ t: 75, text: 'Photo · 1:15', note: false, attached: true });
    // The note of the same second comes first.
    expect(lines[at - 1]).toMatchObject({ key: 'n1', note: true });
    expect(lines.at(-1)).toMatchObject({ key: id(3), text: 'PDF · 1:23:20', attached: true });
    expect(new Set(lines.map((line) => line.key)).size).toBe(lines.length);
  });

  it('shows them before anything has been transcribed', () => {
    expect(liveLines([], [], [{ id: id(2), kind: 'photo', t: 12 }]).map((line) => line.text)).toEqual(['Photo · 0:12']);
    expect(liveLines([heard(0)], [])).toEqual(liveLines([heard(0)], [], undefined));
  });
});

describe('the request an attachment becomes', () => {
  it('adds to the recording being made, at that second, and says nothing when it lands', () => {
    const add = attachAdd({ id: id(9), recordingId: id(1), itemIds: [id(2), id(3)], t: 754, capturedAt: AT });
    expect(add).toEqual({ id: id(9), into: id(1), itemIds: [id(2), id(3)], capturedAt: AT, at: [754, 754], quiet: true });
    const request = addRequest(add);
    expect(request).toEqual({ action: 'combine', id: id(9), item_ids: [id(2), id(3)], into: id(1), at_seconds: [754, 754] });
    expect(CaptureRequest.safeParse(request).success).toBe(true);
  });

  it('waits until the server knows the recording, and no longer than that', () => {
    const add = attachAdd({ id: id(9), recordingId: id(1), itemIds: [id(2)], t: 5, capturedAt: AT });
    expect(addHeld(add, [{ id: id(1), sync: { started: false } }])).toBe(true);
    // Started is enough: it does not wait for Stop, or for the recording to be read.
    expect(addHeld(add, [{ id: id(1), sync: { started: true } }])).toBe(false);
    // The journal is gone once the recording was sent in full.
    expect(addHeld(add, [])).toBe(false);
  });

  it('a voice note being added waits for as long as the phone still keeps its journal', () => {
    const voice = { id: id(8), into: id(5), itemIds: [id(1)], capturedAt: AT };
    expect(addHeld(voice, [{ id: id(1), sync: { started: true } }])).toBe(true);
    expect(addHeld(voice, [])).toBe(false);
  });
});

describe('an attachment the recording did not take', () => {
  it('is said once, with where it is now', () => {
    expect(refusedAttachMessage(1)).toEqual({ text: 'Couldn’t attach that', sub: 'It is its own save' });
    expect(refusedAttachMessage(3)).toEqual({ text: 'Couldn’t attach those', sub: 'Each is its own save' });
  });

  it('says nothing when nothing of it reached Scribe', () => {
    expect(refusedAttachMessage(0)).toBeNull();
  });
});
