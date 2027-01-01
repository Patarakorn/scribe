// M18: Ask edits a save's write-up from what the person says. What an edit may change, how it is
// put into the stored save, the reasons it is refused, and the digest Undo checks against.
import { describe, expect, it } from 'vitest';

import type { Article } from '../src/understand';
import {
  applyWriteupEdit,
  EditedBlock,
  stableJson,
  WRITEUP_BLOCKS_MAX,
  writeupBlocks,
  writeupDigest,
  writeupOf,
  type Writeup,
} from '../src/writeup-edit';

const article = (blocks: Article['blocks'], over: Partial<Article> = {}): Article => ({
  kicker: 'Reel',
  headline: 'Hot pot Saturday',
  dek: 'Two broths, one pot, and a list sorted by aisle.',
  source_line: 'From a reel, saved Dec 16',
  hero: { path: 'u/i/hero.jpg', caption: null, focus: null },
  blocks,
  marks: [],
  pages: [],
  ...over,
});
const BLOCKS: Article['blocks'] = [
  { type: 'p', text: 'One mild broth and one spicy.' },
  { type: 'h', text: 'What to buy' },
  { type: 'img', path: 'u/i/pic.jpg', caption: 'The pot.' },
  { type: 'q', text: 'Bring more tofu.', attribution: 'Ana' },
  { type: 'place', number: 1, name: 'Sushi Nami', neighborhood: 'Yurakucho', text: 'Under the tracks.' },
  { type: 'p', text: 'Eat the noodles last.' },
];
const item = (over: Partial<Writeup> = {}): Writeup => ({
  title: 'Hot pot Saturday',
  title_edited: false,
  dek: 'Two broths, one pot, and a list sorted by aisle.',
  article: article(BLOCKS),
  text_edited: false,
  ...over,
});
const ok = (result: ReturnType<typeof applyWriteupEdit>) => {
  if (!result.ok) throw new Error(`refused: ${result.reason}`);
  return result;
};
const blocksOf = (writeup: Writeup) => (writeup.article as Article).blocks;

describe('what is read out to the model', () => {
  it('numbers every block, so an edit can keep a block by its index', () => {
    const shown = writeupBlocks(item().article);
    expect(shown).toHaveLength(BLOCKS.length);
    expect(shown[0]).toEqual({ i: 0, type: 'p', text: 'One mild broth and one spicy.' });
    expect(shown[2]).toEqual({ i: 2, type: 'img', caption: 'The pot.' });
    expect(shown[4]).toEqual({ i: 4, type: 'place', number: 1, name: 'Sushi Nami', neighborhood: 'Yurakucho', text: 'Under the tracks.' });
  });

  it('is nothing for a save with no article', () => {
    expect(writeupBlocks(null)).toEqual([]);
  });

  it('takes the write-up columns of a row and nothing else', () => {
    const row = { id: 'x', raw_text: 'the transcript', title: 'T', title_edited: true, dek: null, article: { blocks: [] }, text_edited: true, status: 'ready' };
    expect(writeupOf(row)).toEqual({ title: 'T', title_edited: true, dek: null, article: { blocks: [] }, text_edited: true });
  });
});

describe('an edit that is put in', () => {
  it('shortens the summary line, in the column and in the article', () => {
    const result = ok(applyWriteupEdit(item(), { dek: 'Two broths in one pot.' }));
    expect(result.after.dek).toBe('Two broths in one pot.');
    expect((result.after.article as Article).dek).toBe('Two broths in one pot.');
    expect(result.after.text_edited).toBe(true);
    expect(result.changed).toEqual({ title: false, dek: true, blocks: false });
    // Everything else in the article is as it was.
    expect(blocksOf(result.after)).toEqual(BLOCKS);
    expect((result.after.article as Article).hero).toEqual({ path: 'u/i/hero.jpg', caption: null, focus: null });
  });

  it('renames the save: the title is marked as the person’s, and the headline follows', () => {
    const result = ok(applyWriteupEdit(item(), { title: '  Weekly   hot pot plan ' }));
    expect(result.after.title).toBe('Weekly hot pot plan');
    expect(result.after.title_edited).toBe(true);
    expect((result.after.article as Article).headline).toBe('Weekly hot pot plan');
    expect(result.after.text_edited).toBe(false);
  });

  it('adds a section at the end, keeping every block before it', () => {
    const blocks: EditedBlock[] = [...BLOCKS.map((_, keep) => ({ keep })), { type: 'h', text: 'Cardio' }, { type: 'p', text: 'Walk home after dinner.' }];
    const result = ok(applyWriteupEdit(item(), { blocks }));
    expect(blocksOf(result.after)).toEqual([...BLOCKS, { type: 'h', text: 'Cardio' }, { type: 'p', text: 'Walk home after dinner.' }]);
    expect(result.changed.blocks).toBe(true);
    expect(result.after.text_edited).toBe(true);
  });

  it('removes the last paragraph', () => {
    const result = ok(applyWriteupEdit(item(), { blocks: BLOCKS.slice(0, -1).map((_, keep) => ({ keep })) }));
    expect(blocksOf(result.after)).toEqual(BLOCKS.slice(0, -1));
  });

  it('reorders blocks, pictures and places included', () => {
    const result = ok(applyWriteupEdit(item(), { blocks: [5, 4, 3, 2, 1, 0].map((keep) => ({ keep })) }));
    expect(blocksOf(result.after)).toEqual([...BLOCKS].reverse());
  });

  it('rewords a kept block and leaves its other fields', () => {
    const result = ok(applyWriteupEdit(item(), { blocks: BLOCKS.map((_, keep) => (keep === 4 ? { keep, text: 'Below the train line, cash only.' } : { keep })) }));
    expect(blocksOf(result.after)[4]).toEqual({ type: 'place', number: 1, name: 'Sushi Nami', neighborhood: 'Yurakucho', text: 'Below the train line, cash only.' });
  });

  it('takes whole blocks written out again, as the model may send them', () => {
    const written = BLOCKS.map((block) => ({ ...block }));
    written[0] = { type: 'p', text: 'A mild broth and a spicy one.' };
    const result = ok(applyWriteupEdit(item(), { blocks: written }));
    expect(blocksOf(result.after)[0]).toEqual({ type: 'p', text: 'A mild broth and a spicy one.' });
    expect(blocksOf(result.after).slice(1)).toEqual(BLOCKS.slice(1));
  });

  it('drops the fields a block of its type does not have, and fills the ones it needs', () => {
    const result = ok(applyWriteupEdit(item(), { blocks: [{ keep: 0 }, { type: 'q', text: 'Less salt.', name: 'stray' }] }));
    expect(blocksOf(result.after)[1]).toEqual({ type: 'q', text: 'Less salt.', attribution: null });
  });

  it('keeps the words the article carries besides its blocks (pages, the source line)', () => {
    const withPages = item({ article: article(BLOCKS, { pages: [{ label: 'Page 1', path: null, bucket: null, item_id: null, note: null }] }) });
    const result = ok(applyWriteupEdit(withPages, { dek: 'Shorter.' }));
    expect((result.after.article as Article).pages).toHaveLength(1);
    expect((result.after.article as Article).source_line).toBe('From a reel, saved Dec 16');
  });

  it('empties the summary line when asked with an empty string, and treats null as no change', () => {
    expect(ok(applyWriteupEdit(item(), { dek: '' })).after.dek).toBeNull();
    expect(applyWriteupEdit(item(), { dek: null, title: null, blocks: null })).toEqual({ ok: false, reason: expect.stringMatching(/nothing/i) });
  });
});

describe('the moments under a video', () => {
  const timed: Article['blocks'] = [
    { type: 'p', text: 'A talk in three parts.' },
    { type: 'ts', at: '0:42', title: 'The loop', text: 'Propose, run, read.' },
    { type: 'ts', at: '2:14', title: 'Tools', text: 'Described as text.' },
  ];
  const fromBlocks = item({ article: article(timed, { marks: [{ time: 42, label: 'The loop' }, { time: 134, label: 'Tools' }] }) });

  it('follow the timestamped notes they were made from: renamed, removed and added', () => {
    const result = ok(
      applyWriteupEdit(fromBlocks, {
        blocks: [{ keep: 0 }, { keep: 1, title: 'The agent loop' }, { type: 'ts', at: '9:05', title: 'Evals', text: 'Keep a fixed set.' }],
      }),
    );
    expect((result.after.article as Article).marks).toEqual([
      { time: 42, label: 'The agent loop' },
      { time: 545, label: 'Evals' },
    ]);
  });

  it('that came from somewhere else (places, chapters) are left as they are', () => {
    const other = item({ article: article(timed, { marks: [{ time: 8, label: 'Sushi Nami' }] }) });
    const result = ok(applyWriteupEdit(other, { blocks: [{ keep: 0 }] }));
    expect((result.after.article as Article).marks).toEqual([{ time: 8, label: 'Sushi Nami' }]);
  });
});

describe('an edit that is refused, with a reason the model can act on', () => {
  const refused = (result: ReturnType<typeof applyWriteupEdit>) => {
    if (result.ok) throw new Error('expected a refusal');
    return result.reason;
  };

  it('a picture that is not one of the save’s own', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ keep: 0 }, { type: 'img', path: 'someone/else/photo.jpg', caption: 'Look' }] }))).toMatch(/picture/i);
  });

  it('a kept picture may move, and may get a new caption, but not a new file', () => {
    expect(ok(applyWriteupEdit(item(), { blocks: [{ keep: 2, caption: 'The pot, steaming.' }, { keep: 0 }] })).after.article).toMatchObject({ blocks: [{ type: 'img', path: 'u/i/pic.jpg', caption: 'The pot, steaming.' }, BLOCKS[0]] });
    expect(refused(applyWriteupEdit(item(), { blocks: [{ keep: 2, path: 'u/i/other.jpg' }] }))).toMatch(/picture/i);
    // Written out again with its own path, a picture is the save's own.
    expect(ok(applyWriteupEdit(item(), { blocks: [{ type: 'img', path: 'u/i/pic.jpg', caption: null }] })).ok).toBe(true);
  });

  it('a place the save does not have', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ keep: 0 }, { type: 'place', number: 2, name: 'Invented Izakaya', neighborhood: null, text: 'Great.' }] }))).toMatch(/place/i);
    // One of the save's own places (from its list) may be written in.
    expect(ok(applyWriteupEdit(item(), { blocks: [{ keep: 0 }, { type: 'place', number: 2, name: 'Curry Hatch', neighborhood: null, text: 'Half and half.' }] }, { places: ['Curry Hatch'] })).ok).toBe(true);
  });

  it('a block of a kind the article does not know', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ type: 'table', text: 'x' } as unknown as EditedBlock] }))).toMatch(/kind/i);
  });

  it('a block with no words', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ type: 'p', text: '   ' }] }))).toMatch(/block 0/i);
  });

  it('a block kept by an index the article does not have', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ keep: 99 }] }))).toMatch(/99/);
  });

  it('a kept block given another kind', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [{ keep: 0, type: 'h' }] }))).toMatch(/kind/i);
  });

  it('an empty write-up', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: [] }))).toMatch(/empty/i);
  });

  it('too many blocks, or too many words in one', () => {
    expect(refused(applyWriteupEdit(item(), { blocks: Array.from({ length: WRITEUP_BLOCKS_MAX + 1 }, () => ({ type: 'p', text: 'x' })) }))).toMatch(/blocks/i);
    expect(refused(applyWriteupEdit(item(), { blocks: [{ type: 'p', text: 'x'.repeat(5000) }] }))).toMatch(/long/i);
    expect(refused(applyWriteupEdit(item(), { title: 'x'.repeat(200) }))).toMatch(/title/i);
    expect(refused(applyWriteupEdit(item(), { dek: 'x'.repeat(2000) }))).toMatch(/summary/i);
  });

  it('an empty title', () => {
    expect(refused(applyWriteupEdit(item(), { title: '  ' }))).toMatch(/title/i);
  });

  it('a save with no write-up', () => {
    expect(refused(applyWriteupEdit(item({ article: null }), { dek: 'Shorter.' }))).toMatch(/write-up/i);
  });

  it('an edit that changes nothing', () => {
    expect(refused(applyWriteupEdit(item(), { dek: item().dek, blocks: BLOCKS.map((_, keep) => ({ keep })) }))).toMatch(/nothing/i);
  });
});

describe('the digest Undo checks', () => {
  it('is the same for the same words, whatever order the database gives the keys in', () => {
    const a = item();
    const reordered = JSON.parse(JSON.stringify({ text_edited: a.text_edited, article: { ...(a.article as object) }, dek: a.dek, title_edited: a.title_edited, title: a.title }));
    const shuffled = { ...reordered, article: Object.fromEntries(Object.entries(reordered.article).reverse()) };
    expect(writeupDigest(shuffled)).toBe(writeupDigest(a));
    expect(stableJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
  });

  it('changes when the title, the summary line or any block changes', () => {
    const base = writeupDigest(item());
    expect(writeupDigest(item({ title: 'Other' }))).not.toBe(base);
    expect(writeupDigest(item({ dek: 'Other.' }))).not.toBe(base);
    expect(writeupDigest(item({ article: article([...BLOCKS.slice(0, -1), { type: 'p', text: 'Eat the noodles first.' }]) }))).not.toBe(base);
  });

  it('is short enough for the column', () => {
    expect(writeupDigest(item()).length).toBeGreaterThan(0);
    expect(writeupDigest(item()).length).toBeLessThanOrEqual(128);
  });
});
