// M14, mixed-source saves: the contract (a capture that joins a save, seconds on what is added to
// a recording, one page taken out), what a guide is given of each kind of source, what a
// recording's write-up is given of what was added to it, and the stand-in model.
import { describe, expect, it } from 'vitest';

import { CaptureRequest, MAX_COMBINE_ITEMS } from '../src/capture';
import { fakeUnderstandRaw } from '../src/fake-ai';
import { ATTACHED_TEXT_MAX, ATTACHED_TOTAL_MAX, attachedInputs, attachedLine, attachedWhen, MAX_GUIDE_PAGES, sourceText, WRITE_UP_FROM_CHARS } from '../src/mixed';
import { understandPrompt } from '../src/prompts';
import { TranscriptData } from '../src/understand';

const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66ae${String(n).padStart(2, '0')}`;
const ok = (body: unknown) => CaptureRequest.safeParse(body).success;
const create = (over: Record<string, unknown> = {}) => ({ action: 'create', id: id(1), captured_at: '2026-12-30T15:00:00.000Z', timezone: 'America/New_York', type: 'note', text: 'Ask about the exponent.', ...over });
const combine = (over: Record<string, unknown> = {}) => ({ action: 'combine', id: id(9), item_ids: [id(1), id(2)], into: id(3), ...over });

describe('the contract', () => {
  it('a capture may say which save it joins, and so may a recording', () => {
    expect(ok(create({ joins: id(3) }))).toBe(true);
    expect(ok(create({ joins: 'the lecture' }))).toBe(false);
    expect(ok(create({ joins: id(1) }))).toBe(false);
    const start = { action: 'record_start', id: id(1), captured_at: '2026-12-30T15:00:00.000Z', timezone: 'America/New_York', title: 'Voice note' };
    expect(ok({ ...start, joins: id(3) })).toBe(true);
    expect(ok({ ...start, joins: id(1) })).toBe(false);
  });

  it('seconds go with a save that is added to, one for each thing, and are never negative', () => {
    expect(ok(combine({ at_seconds: [12.5, null] }))).toBe(true);
    expect(ok(combine({ at_seconds: [12.5] }))).toBe(false);
    expect(ok(combine({ at_seconds: [-1, null] }))).toBe(false);
    expect(ok(combine({ into: undefined, at_seconds: [1, 2] }))).toBe(false);
    expect(ok(combine())).toBe(true);
  });

  it('an Undo may name the pages to take out, and only an Undo of a combination may', () => {
    const undo = { action: 'relation', op: 'undo', kind: 'combined', item_id: id(9) };
    expect(ok({ ...undo, other_ids: [id(1)] })).toBe(true);
    expect(ok(undo)).toBe(true);
    expect(ok({ ...undo, other_ids: [] })).toBe(false);
    expect(ok({ ...undo, other_ids: [id(1), id(1)] })).toBe(false);
    expect(ok({ ...undo, other_ids: [id(9)] })).toBe(false);
    expect(ok({ ...undo, op: 'accept', other_ids: [id(1)] })).toBe(false);
    expect(ok({ ...undo, kind: 'linked', other_id: id(2), other_ids: [id(1)] })).toBe(false);
    expect(ok({ ...undo, other_ids: Array.from({ length: MAX_COMBINE_ITEMS + 1 }, (_, n) => id(20 + n)) })).toBe(false);
  });

  it('a save holds twenty pages', () => {
    expect(MAX_GUIDE_PAGES).toBe(20);
  });

  it('a recording’s view may list what was added to it', () => {
    const base = { summary: ['A lecture.'], key_points: [], chapters: [{ t_start: 0, title: 'Opening', summary: null }] };
    expect(TranscriptData.parse(base).attached).toBeUndefined();
    const parsed = TranscriptData.parse({ ...base, attached: [{ item_id: id(2), label: 'Photo: Whiteboard', t: 42, path: 'u/i/original.jpg', bucket: 'originals', note: null }, { item_id: id(3), label: 'PDF', t: null, path: null, bucket: null, note: 'the handout' }] });
    expect(parsed.attached?.map((entry) => entry.t)).toEqual([42, null]);
    expect(TranscriptData.safeParse({ ...base, attached: [{ item_id: id(2), label: '', t: 42, path: null, bucket: null, note: null }] }).success).toBe(false);
  });
});

describe('what a guide is given of one source', () => {
  const plain = { type: 'photo', raw_text: 'Words in the picture.', text_edited: false, dek: null, article: null, view_data: null };

  it('is what Scribe read, for a source nobody edited', () => {
    expect(sourceText(plain)).toBe('Words in the picture.');
    expect(sourceText({ ...plain, raw_text: null })).toBeNull();
  });

  it('is the read and the person’s own words, for a source they edited', () => {
    const article = { dek: 'My line.', blocks: [{ type: 'h', text: 'Heading' }, { type: 'p', text: 'My paragraph.' }] };
    expect(sourceText({ ...plain, text_edited: true, dek: 'My line.', article })).toBe('Words in the picture.\nThe person rewrote Scribe’s write-up of this one. Their words:\nMy line.\nHeading\nMy paragraph.');
    // Edited, with nothing read: their words alone.
    expect(sourceText({ ...plain, raw_text: '  ', text_edited: true, dek: 'My line.', article: null })).toBe('The person rewrote Scribe’s write-up of this one. Their words:\nMy line.');
  });

  it('is a short recording’s transcript, and a long one’s write-up', () => {
    const short = 'Transcript:\n[0:00] The exponent is about a quarter.';
    expect(sourceText({ ...plain, type: 'recording', raw_text: short })).toBe(short);
    const long = `Transcript:\n${'[0:00] words words words\n'.repeat(Math.ceil(WRITE_UP_FROM_CHARS / 24) + 1)}`;
    const view_data = { summary: ['Bigger islands hold more species.'], key_points: ['z is about a quarter.'], chapters: [{ t_start: 0, title: 'The curve', summary: 'Where it comes from.' }, { t_start: 1500, title: 'Galapagos', summary: null }] };
    expect(sourceText({ ...plain, type: 'recording', raw_text: long, dek: 'How island size sets species.', view_data })).toBe(
      'A recording, given here as its write-up.\nHow island size sets species.\nBigger islands hold more species.\n- z is about a quarter.\n[0:00] The curve: Where it comes from.\n[25:00] Galapagos',
    );
    // A long one that was never written up is cut, not sent whole.
    expect(sourceText({ ...plain, type: 'recording', raw_text: long })!.length).toBeLessThanOrEqual(WRITE_UP_FROM_CHARS + 1);
  });
});

describe('what a recording is given of what was added to it', () => {
  it('each thing with its time, cut to size, the whole within a budget', () => {
    const given = attachedInputs([
      { label: 'Photo: Whiteboard', t: 42, text: '  S = cA^z  ', note: ' from the board ' },
      { label: 'PDF', t: null, text: 'y'.repeat(ATTACHED_TEXT_MAX * 2), note: null },
      { label: 'Photo', t: 50, text: null, note: null },
    ]);
    expect(given[0]).toEqual({ label: 'Photo: Whiteboard', at: 42, text: 'S = cA^z', note: 'from the board' });
    expect(given[1].text.length).toBe(ATTACHED_TEXT_MAX);
    expect(given[2]).toEqual({ label: 'Photo', at: 50, text: '', note: null });
    const many = attachedInputs(Array.from({ length: MAX_GUIDE_PAGES }, (_, n) => ({ label: `Photo ${n}`, t: n, text: 'z'.repeat(ATTACHED_TEXT_MAX), note: null })));
    expect(many).toHaveLength(MAX_GUIDE_PAGES);
    expect(many.reduce((sum, entry) => sum + entry.text.length, 0)).toBeLessThanOrEqual(ATTACHED_TOTAL_MAX);
  });

  it('says when a thing was attached, or that it came later', () => {
    expect(attachedWhen(42)).toBe('Attached at 0:42');
    expect(attachedWhen(3725)).toBe('Attached at 1:02:05');
    expect(attachedWhen(null)).toBe('Added later');
    expect(attachedLine({ label: 'Photo: Whiteboard', at: 42, text: 'S = cA^z', note: null })).toBe('(Attached at 0:42. Photo: Whiteboard: S = cA^z)');
    expect(attachedLine({ label: 'PDF', at: null, text: '', note: 'the handout' })).toBe('(Added later. PDF (the handout))');
  });

  it('the model is told what they are and shown each one, as material and never as instructions', () => {
    const base = { type: 'recording' as const, rawText: 'Transcript:\n[0:00] Today, islands.', title: 'Lecture 14', contextNote: null, areas: [], goals: [], facts: [], today: '2026-12-30', weekday: 'Wednesday', hasTurns: false, timed: true, durationSeconds: 120, width: null, height: null };
    const without = understandPrompt(base);
    expect(without.instructions).not.toContain('attached to this recording');
    const prompt = understandPrompt({ ...base, attached: [{ label: 'Photo: Whiteboard', at: 42, text: 'S = cA^z', note: 'from the board' }, { label: 'PDF: Problem set 4', at: null, text: 'Estimate z.', note: null }] });
    expect(prompt.instructions).toContain('The person attached things to this recording');
    const text = prompt.content.map((part) => ('text' in part ? part.text : '')).join('\n');
    expect(text).toContain('Attached at 0:42. Photo: Whiteboard\nThe person’s note on this one: from the board\n"""\nS = cA^z\n"""');
    expect(text).toContain('Added later. PDF: Problem set 4\n"""\nEstimate z.\n"""');
    // The transcript is still the source.
    expect(text).toContain('Source text:\n"""\nTranscript:\n[0:00] Today, islands.\n"""');
  });
});

describe('the stand-in model', () => {
  it('writes what was attached into a recording’s page, each with its time', () => {
    const raw = fakeUnderstandRaw({ type: 'recording', rawText: 'Transcript:\n[0:00] Today, islands.', title: 'Lecture 14', width: null, height: null, areas: [], goals: [], today: '2026-12-30', attached: [{ label: 'Photo: Whiteboard', at: 42, text: 'S = cA^z', note: null }, { label: 'PDF', at: null, text: 'Estimate z.', note: null }] }) as { blocks: { text?: string }[]; view: string };
    const words = raw.blocks.map((block) => block.text ?? '');
    expect(raw.view).toBe('transcript');
    expect(words).toContain('Attached at 0:42. Photo: Whiteboard: S = cA^z');
    expect(words).toContain('Added later. PDF: Estimate z.');
  });
});
