// M12: what a person may change in what Scribe wrote, how a change is put into the stored save,
// and the request and the job that carry it.
import { describe, expect, it } from 'vitest';

import { CaptureRequest } from '../src/capture';
import { applyTextEdits, articleWords, blockWords, MAX_EDIT_CHARS, TextEdits } from '../src/edits';
import { executionName, JobMessage } from '../src/jobs';
import { parseTimedText, readLinkRawText } from '../src/links';
import { gapLine } from '../src/recording';
import type { Article } from '../src/understand';

const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';

const article = (blocks: Article['blocks'], over: Partial<Article> = {}): Article => ({ kicker: null, headline: 'Hot pot Saturday', dek: 'Two broths.', source_line: null, hero: null, blocks, marks: [], pages: [], ...over });
const BLOCKS: Article['blocks'] = [
  { type: 'p', text: 'One mild broth and one spicy.' },
  { type: 'h', text: 'What to buy' },
  { type: 'img', path: 'u/i/pic.jpg', caption: null },
  { type: 'q', text: 'Bring more tofu.', attribution: 'Ana' },
  { type: 'ts', at: '0:14', title: 'The broth', text: 'Simmer for an hour.' },
  { type: 'place', number: 1, name: 'Sushi Nami', neighborhood: 'Yurakucho', text: 'Under the tracks.' },
  { type: 'ex', name: 'Bench press', sets: '4 × 8', cue: 'Elbows in.', at: null },
];
const VIDEO = ['Title: How an agent harness works', 'By: Ada', '', 'Transcript:', '[0:00] The model proposes.', '[0:42] The harness runs it.', '[1:30] The loop reads the result.'].join('\n');

describe('what can be edited', () => {
  it('is the running words of a block; a picture and an exercise have none', () => {
    expect(BLOCKS.map(blockWords)).toEqual(['One mild broth and one spicy.', 'What to buy', null, 'Bring more tofu.', 'Simmer for an hour.', 'Under the tracks.', null]);
  });

  it('is sent as the parts that changed, each no longer than a long paragraph', () => {
    expect(TextEdits.safeParse({ dek: 'New line', blocks: [{ index: 0, text: 'New words' }], lines: [{ index: 2, text: 'What was said' }] }).success).toBe(true);
    expect(TextEdits.safeParse({}).success).toBe(true);
    expect(TextEdits.safeParse({ blocks: [{ index: -1, text: 'x' }] }).success).toBe(false);
    expect(TextEdits.safeParse({ blocks: [{ index: 0, text: 'x'.repeat(MAX_EDIT_CHARS + 1) }] }).success).toBe(false);
  });
});

describe('applying an edit to the stored save', () => {
  const stored = { dek: 'Two broths.', article: article(BLOCKS), raw_text: 'Hot pot Saturday: two broths.' };

  it('changes the summary line on the save and inside its article, and nothing else', () => {
    const patch = applyTextEdits(stored, { dek: '  Two broths,\n one mild.  ' });
    expect(patch).toEqual({ dek: 'Two broths, one mild.', article: { ...stored.article, dek: 'Two broths, one mild.' } });
  });

  it('clears the summary line when it is emptied', () => {
    expect(applyTextEdits(stored, { dek: '  ' })).toMatchObject({ dek: null, article: { dek: null } });
  });

  it('changes the words of the paragraphs that were edited and leaves every other block as it was', () => {
    const patch = applyTextEdits(stored, { blocks: [{ index: 0, text: 'One mild broth, one spicy, and a quokka.' }, { index: 4, text: 'Simmer for two hours.' }] });
    const blocks = (patch?.article as Article).blocks;
    expect(blocks[0]).toEqual({ type: 'p', text: 'One mild broth, one spicy, and a quokka.' });
    expect(blocks[4]).toEqual({ type: 'ts', at: '0:14', title: 'The broth', text: 'Simmer for two hours.' });
    expect([blocks[1], blocks[2], blocks[3], blocks[5], blocks[6]]).toEqual([BLOCKS[1], BLOCKS[2], BLOCKS[3], BLOCKS[5], BLOCKS[6]]);
    expect(patch).not.toHaveProperty('dek');
    expect(patch).not.toHaveProperty('raw_text');
  });

  it('keeps what else the stored article carries (a field this code does not know)', () => {
    const odd = { ...stored.article, later: { kept: true } } as unknown as Article;
    const patch = applyTextEdits({ ...stored, article: odd }, { blocks: [{ index: 0, text: 'New.' }] });
    expect(patch?.article).toMatchObject({ later: { kept: true }, headline: 'Hot pot Saturday', pages: [] });
  });

  it('removes a paragraph, a heading or a quote that was emptied, and counts by the old positions', () => {
    const patch = applyTextEdits(stored, { blocks: [{ index: 1, text: '' }, { index: 3, text: 'Bring much more tofu.' }] });
    const blocks = (patch?.article as Article).blocks;
    expect(blocks.map((block) => block.type)).toEqual(['p', 'img', 'q', 'ts', 'place', 'ex']);
    expect(blocks[2]).toEqual({ type: 'q', text: 'Bring much more tofu.', attribution: 'Ana' });
  });

  it('leaves a timed note and a place in the article when their words are emptied', () => {
    const blocks = (applyTextEdits(stored, { blocks: [{ index: 4, text: ' ' }, { index: 5, text: '' }] })?.article as Article).blocks;
    expect(blocks[4]).toEqual({ type: 'ts', at: '0:14', title: 'The broth', text: '' });
    expect(blocks[5]).toMatchObject({ type: 'place', name: 'Sushi Nami', text: '' });
  });

  it('ignores an edit to a block with no words, to a place that is not there, and one that changes nothing', () => {
    expect(applyTextEdits(stored, { blocks: [{ index: 2, text: 'A caption' }, { index: 6, text: 'x' }, { index: 40, text: 'x' }, { index: 0, text: ' One mild broth and one spicy. ' }], dek: 'Two broths.' })).toBeNull();
    expect(applyTextEdits(stored, {})).toBeNull();
    expect(applyTextEdits({ dek: null, article: null, raw_text: null }, { dek: 'x', blocks: [{ index: 0, text: 'x' }], lines: [{ index: 0, text: 'x' }] })).toEqual({ dek: 'x' });
  });

  it('changes one line of a transcript where it is kept, with its time, title and caption untouched', () => {
    const patch = applyTextEdits({ dek: null, article: null, raw_text: VIDEO }, { lines: [{ index: 1, text: 'The harness runs\nthe tool.' }] });
    expect(Object.keys(patch ?? {})).toEqual(['raw_text']);
    const read = readLinkRawText(patch?.raw_text as string);
    expect(read).toMatchObject({ title: 'How an agent harness works', author: 'Ada' });
    expect(read.segments).toEqual([{ t: 0, text: 'The model proposes.' }, { t: 42, text: 'The harness runs the tool.' }, { t: 90, text: 'The loop reads the result.' }]);
  });

  it('changes a line of a recording, which is read without the heading', () => {
    const raw = `Transcript:\n[0:00] Welcome to CS 124.\n[1:00] ${gapLine(75)}\n[2:15] Today is cruise calls algorithm.`;
    const patch = applyTextEdits({ dek: null, article: null, raw_text: raw }, { lines: [{ index: 2, text: 'Today is Kruskal’s algorithm.' }] });
    expect(parseTimedText(patch?.raw_text as string).map((line) => line.text)).toEqual(['Welcome to CS 124.', gapLine(75), 'Today is Kruskal’s algorithm.']);
  });

  it('never changes a line that only marks a gap, and an emptied line stays as it was', () => {
    const raw = `Transcript:\n[0:00] Welcome.\n[1:00] ${gapLine(75)}`;
    expect(applyTextEdits({ dek: null, article: null, raw_text: raw }, { lines: [{ index: 1, text: 'Not a gap' }, { index: 0, text: '  ' }, { index: 9, text: 'x' }] })).toBeNull();
  });

  it('does not touch text that has no transcript', () => {
    expect(applyTextEdits({ dek: null, article: null, raw_text: 'A typed note.' }, { lines: [{ index: 0, text: 'x' }] })).toBeNull();
  });
});

describe('the words Ask is given for an edited save', () => {
  it('are the summary line and every block’s words, with the names beside them', () => {
    const words = articleWords({ dek: 'Two broths.', article: article(BLOCKS) });
    for (const part of ['Two broths.', 'One mild broth and one spicy.', 'What to buy', 'Bring more tofu.', 'The broth', 'Simmer for an hour.', 'Sushi Nami', 'Under the tracks.', 'Bench press', 'Elbows in.']) expect(words).toContain(part);
    expect(words).not.toContain('pic.jpg');
  });

  it('are nothing for a save with no article', () => {
    expect(articleWords({ dek: null, article: null })).toBe('');
  });
});

describe('the request and the job', () => {
  it('accepts an edit and "Rewrite from the original" for one save', () => {
    expect(CaptureRequest.safeParse({ action: 'edit', id: ITEM, edits: { blocks: [{ index: 0, text: 'New words' }] } }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'edit', id: 'not-an-id', edits: {} }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'edit', id: ITEM }).success).toBe(false);
    expect(CaptureRequest.safeParse({ action: 'rewrite_original', id: ITEM }).success).toBe(true);
    expect(CaptureRequest.safeParse({ action: 'rewrite_original' }).success).toBe(false);
  });

  it('has a job that only chunks a save again', () => {
    const job = { v: 1, kind: 'reindex', job_id: JOB, item_id: ITEM, user_id: USER };
    const parsed = JobMessage.safeParse(job);
    expect(parsed.success).toBe(true);
    expect(parsed.success && executionName(parsed.data)).toBe(`reindex-${JOB}`);
    expect(JobMessage.safeParse({ ...job, item_id: undefined }).success).toBe(false);
  });
});
