// M12: what a person may change in what Scribe wrote, how a change is put into the stored save,
// and the request and the job that carry it.
import { describe, expect, it } from 'vitest';

import { CaptureRequest } from '../src/capture';
import { applyTextEdits, articleWords, blockWords, editsFit, MAX_EDIT_CHARS, TextEdits } from '../src/edits';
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

  it('is sent as the parts that changed, each with the words it was typed over, and no longer than a long paragraph', () => {
    expect(TextEdits.safeParse({ dek: { text: 'New line', was: 'Old line' }, blocks: [{ index: 0, text: 'New words', was: 'Old words' }], lines: [{ index: 2, text: 'What was said', was: 'What was heard' }] }).success).toBe(true);
    expect(TextEdits.safeParse({}).success).toBe(true);
    expect(TextEdits.safeParse({ blocks: [{ index: -1, text: 'x', was: 'y' }] }).success).toBe(false);
    expect(TextEdits.safeParse({ blocks: [{ index: 0, text: 'x'.repeat(MAX_EDIT_CHARS + 1), was: 'y' }] }).success).toBe(false);
    // An edit that does not say what it was typed over could land on other words: it is not an edit.
    expect(TextEdits.safeParse({ blocks: [{ index: 0, text: 'New words' }] }).success).toBe(false);
    expect(TextEdits.safeParse({ lines: [{ index: 0, text: 'New words' }] }).success).toBe(false);
    expect(TextEdits.safeParse({ dek: 'New line' }).success).toBe(false);
  });
});

/** An edit of one block of BLOCKS, typed over what that block holds. */
const b = (index: number, text: string) => ({ index, text, was: blockWords(BLOCKS[index]) ?? '' });
/** An edit of one line, typed over `was`. */
const l = (index: number, text: string, was = '') => ({ index, text, was });
const dek = (text: string, was = 'Two broths.') => ({ text, was });

describe('applying an edit to the stored save', () => {
  const stored = { dek: 'Two broths.', article: article(BLOCKS), raw_text: 'Hot pot Saturday: two broths.' };

  it('changes the summary line on the save and inside its article, and nothing else', () => {
    const patch = applyTextEdits(stored, { dek: dek('  Two broths,\n one mild.  ') });
    expect(patch).toEqual({ dek: 'Two broths, one mild.', article: { ...stored.article, dek: 'Two broths, one mild.' } });
  });

  it('clears the summary line when it is emptied', () => {
    expect(applyTextEdits(stored, { dek: dek('  ') })).toMatchObject({ dek: null, article: { dek: null } });
  });

  it('changes the words of the paragraphs that were edited and leaves every other block as it was', () => {
    const patch = applyTextEdits(stored, { blocks: [b(0, 'One mild broth, one spicy, and a quokka.'), b(4, 'Simmer for two hours.')] });
    const blocks = (patch?.article as Article).blocks;
    expect(blocks[0]).toEqual({ type: 'p', text: 'One mild broth, one spicy, and a quokka.' });
    expect(blocks[4]).toEqual({ type: 'ts', at: '0:14', title: 'The broth', text: 'Simmer for two hours.' });
    expect([blocks[1], blocks[2], blocks[3], blocks[5], blocks[6]]).toEqual([BLOCKS[1], BLOCKS[2], BLOCKS[3], BLOCKS[5], BLOCKS[6]]);
    expect(patch).not.toHaveProperty('dek');
    expect(patch).not.toHaveProperty('raw_text');
  });

  it('keeps what else the stored article carries (a field this code does not know)', () => {
    const odd = { ...stored.article, later: { kept: true } } as unknown as Article;
    const patch = applyTextEdits({ ...stored, article: odd }, { blocks: [b(0, 'New.')] });
    expect(patch?.article).toMatchObject({ later: { kept: true }, headline: 'Hot pot Saturday', pages: [] });
  });

  it('removes a paragraph, a heading or a quote that was emptied, and counts by the old positions', () => {
    const patch = applyTextEdits(stored, { blocks: [b(1, ''), b(3, 'Bring much more tofu.')] });
    const blocks = (patch?.article as Article).blocks;
    expect(blocks.map((block) => block.type)).toEqual(['p', 'img', 'q', 'ts', 'place', 'ex']);
    expect(blocks[2]).toEqual({ type: 'q', text: 'Bring much more tofu.', attribution: 'Ana' });
  });

  it('leaves a timed note and a place in the article when their words are emptied', () => {
    const blocks = (applyTextEdits(stored, { blocks: [b(4, ' '), b(5, '')] })?.article as Article).blocks;
    expect(blocks[4]).toEqual({ type: 'ts', at: '0:14', title: 'The broth', text: '' });
    expect(blocks[5]).toMatchObject({ type: 'place', name: 'Sushi Nami', text: '' });
  });

  it('ignores an edit to a block with no words, to a place that is not there, and one that changes nothing', () => {
    expect(applyTextEdits(stored, { blocks: [b(2, 'A caption'), b(6, 'x'), b(40, 'x'), b(0, ' One mild broth and one spicy. ')], dek: dek('Two broths.') })).toBeNull();
    expect(applyTextEdits(stored, {})).toBeNull();
    expect(applyTextEdits({ dek: null, article: null, raw_text: null }, { dek: dek('x', ''), blocks: [b(0, 'x')], lines: [l(0, 'x')] })).toEqual({ dek: 'x' });
  });

  it('changes one line of a transcript where it is kept, with its time, title and caption untouched', () => {
    const patch = applyTextEdits({ dek: null, article: null, raw_text: VIDEO }, { lines: [l(1, 'The harness runs\nthe tool.', 'The harness runs it.')] });
    expect(Object.keys(patch ?? {})).toEqual(['raw_text']);
    const read = readLinkRawText(patch?.raw_text as string);
    expect(read).toMatchObject({ title: 'How an agent harness works', author: 'Ada' });
    expect(read.segments).toEqual([{ t: 0, text: 'The model proposes.' }, { t: 42, text: 'The harness runs the tool.' }, { t: 90, text: 'The loop reads the result.' }]);
  });

  it('changes a line of a recording, which is read without the heading', () => {
    const raw = `Transcript:\n[0:00] Welcome to CS 124.\n[1:00] ${gapLine(75)}\n[2:15] Today is cruise calls algorithm.`;
    const patch = applyTextEdits({ dek: null, article: null, raw_text: raw }, { lines: [l(2, 'Today is Kruskal’s algorithm.', 'Today is cruise calls algorithm.')] });
    expect(parseTimedText(patch?.raw_text as string).map((line) => line.text)).toEqual(['Welcome to CS 124.', gapLine(75), 'Today is Kruskal’s algorithm.']);
  });

  it('never changes a line that only marks a gap, and an emptied line stays as it was', () => {
    const raw = `Transcript:\n[0:00] Welcome.\n[1:00] ${gapLine(75)}`;
    expect(applyTextEdits({ dek: null, article: null, raw_text: raw }, { lines: [l(1, 'Not a gap', gapLine(75)), l(0, '  ', 'Welcome.'), l(9, 'x')] })).toBeNull();
  });

  it('does not touch text that has no transcript', () => {
    expect(applyTextEdits({ dek: null, article: null, raw_text: 'A typed note.' }, { lines: [l(0, 'x')] })).toBeNull();
  });
});

describe('an edit typed over words that are no longer there', () => {
  const stored = { dek: 'Two broths.', article: article(BLOCKS), raw_text: VIDEO };

  it('fits when every part is still what it was typed over, give or take the space around it', () => {
    expect(editsFit(stored, { dek: dek('Two broths, one mild.'), blocks: [b(0, 'A quokka.'), { index: 4, text: 'Simmer for two hours.', was: ' Simmer for  an hour. ' }], lines: [l(1, 'The harness runs the tool.', 'The harness runs it.')] })).toBe(true);
    expect(editsFit(stored, {})).toBe(true);
  });

  it('does not fit when the save was written again and another paragraph sits at that place', () => {
    const rewritten = { ...stored, article: article([{ type: 'p', text: 'With your note in mind: Ana is vegetarian' }, ...BLOCKS]) };
    // Typed over "One mild broth and one spicy.", which is the second block now: the first is not to be overwritten.
    expect(editsFit(rewritten, { blocks: [b(0, 'One mild broth, one spicy, and a quokka.')] })).toBe(false);
    expect(editsFit(rewritten, { blocks: [{ index: 1, text: 'One mild broth, one spicy, and a quokka.', was: 'One mild broth and one spicy.' }] })).toBe(true);
  });

  it('does not fit when the summary line changed, or was typed where the save now has one', () => {
    expect(editsFit({ ...stored, dek: 'Two broths and a side.' }, { dek: dek('Two broths, one mild.') })).toBe(false);
    expect(editsFit(stored, { dek: dek('A new line', '') })).toBe(false);
    expect(editsFit({ ...stored, dek: null }, { dek: dek('A new line', '') })).toBe(true);
  });

  it('does not fit a block that is gone or has no words, a line that is gone, or a line that marks a gap', () => {
    expect(editsFit(stored, { blocks: [b(40, 'x')] })).toBe(false);
    expect(editsFit(stored, { blocks: [{ index: 2, text: 'A caption', was: '' }] })).toBe(false);
    expect(editsFit({ ...stored, article: null }, { blocks: [b(0, 'x')] })).toBe(false);
    expect(editsFit(stored, { lines: [l(9, 'x', 'y')] })).toBe(false);
    expect(editsFit(stored, { lines: [l(1, 'The harness runs the tool.', 'The harness ran it.')] })).toBe(false);
    expect(editsFit({ ...stored, raw_text: 'A typed note.' }, { lines: [l(0, 'x', 'A typed note.')] })).toBe(false);
    const gap = `Transcript:\n[0:00] Welcome.\n[1:00] ${gapLine(75)}`;
    expect(editsFit({ ...stored, raw_text: gap }, { lines: [l(1, 'Not a gap', gapLine(75))] })).toBe(false);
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
    expect(CaptureRequest.safeParse({ action: 'edit', id: ITEM, edits: { blocks: [{ index: 0, text: 'New words', was: 'Old words' }] } }).success).toBe(true);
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
