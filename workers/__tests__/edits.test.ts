// M12: words the person edited stay theirs when a save is written again, come back to Scribe's
// with "Rewrite from the original", and are chunked so Ask finds them.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runReindex } from '../src/pipeline/reindex';
import { runRewrite } from '../src/pipeline/rewrite';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T16:00:00.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const MINE = [
  { type: 'p', text: 'The quokka ferry leaves from pier nine at noon.' },
  { type: 'p', text: 'Bring a jumper.' },
];
const ARTICLE = { kicker: 'Note', headline: 'Hot pot Saturday', dek: 'My own summary line.', source_line: 'From a note you typed, saved Dec 24', hero: null, blocks: MINE, marks: [], pages: [] };

function setup(over: Row = {}, ai: Partial<Ai> = {}, stage = 'rewrite') {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [{ id: 'a0000003-0000-4000-8000-000000000000', user_id: USER, name: 'Fun', emoji: '🎈', created_by: 'user', deleted_at: null }],
    items: [
      {
        id: ITEM,
        user_id: USER,
        type: 'note',
        status: 'ready',
        error: null,
        raw_text: 'Hot pot Saturday: two broths, one mild and one spicy.\n\nAsk Ana about tofu.',
        context_note: 'Ana is vegetarian',
        rewriting: stage !== 'reindex',
        title: 'Hot pot Saturday',
        title_edited: false,
        text_edited: true,
        dek: 'My own summary line.',
        article: ARTICLE,
        view: 'article',
        view_data: null,
        original_path: null,
        original_mime: null,
        original_name: null,
        original_width: null,
        original_height: null,
        triage: null,
        captured_at: '2026-12-24T15:00:00.000Z',
        created_at: '2026-12-24T15:00:00.000Z',
        deleted_at: null,
        ...over,
      },
    ],
    item_areas: [{ item_id: ITEM, area_id: 'a0000003-0000-4000-8000-000000000000', user_id: USER, assigned_by: 'user' }],
    actionables: [],
    item_chunks: [{ id: 'old-chunk', item_id: ITEM, user_id: USER, ord: 0, content: 'old', embedding: '[]' }],
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage, status: 'queued' }],
  });
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  return { store, deps, item: () => store.table('items')[0], chunks: () => store.table('item_chunks').map((row) => String(row.content)) };
}

describe('a rewrite of a save whose words were edited', () => {
  it('keeps the summary line and the paragraphs as the person left them', async () => {
    const t = setup();
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    const article = t.item().article as { dek: string | null; blocks: unknown[]; headline: string };
    expect(article.blocks).toEqual(MINE);
    expect([t.item().dek, article.dek]).toEqual(['My own summary line.', 'My own summary line.']);
    expect(t.item()).toMatchObject({ text_edited: true, rewriting: false, status: 'ready' });
  });

  it('still writes the rest again: the article is Scribe’s once the mark is off', async () => {
    const t = setup({ text_edited: false });
    await runRewrite(job, async () => t.deps);
    const article = t.item().article as { blocks: { text: string }[] };
    expect(article.blocks[0].text).toBe('With your note in mind: Ana is vegetarian');
    expect(article.blocks).not.toContainEqual(MINE[0]);
    expect(t.item().dek).not.toBe('My own summary line.');
  });

  it('chunks the edited words beside what was read, so a search finds either', async () => {
    const t = setup();
    await runRewrite(job, async () => t.deps);
    expect(t.chunks().some((content) => content.includes('quokka ferry'))).toBe(true);
    expect(t.chunks().some((content) => content.includes('two broths'))).toBe(true);
    const ords = t.store.table('item_chunks').map((row) => row.ord);
    expect(new Set(ords).size).toBe(ords.length);
  });

  it('chunks only what was read when nothing was edited', async () => {
    const t = setup({ text_edited: false });
    await runRewrite(job, async () => t.deps);
    expect(t.chunks().some((content) => content.includes('quokka'))).toBe(false);
  });

  it('keeps an edited summary line when the model writes no article this time', async () => {
    const usage = { model: 'stand-in', input_tokens: 0, output_tokens: 0 };
    const t = setup({ type: 'photo', original_path: `${USER}/${ITEM}/original.jpg`, original_mime: 'image/jpeg' }, { understand: async () => ({ raw: { title: 'A photo', dek: 'Scribe’s line', view: 'media_only' }, usage }) });
    await runRewrite(job, async () => t.deps);
    expect(t.item()).toMatchObject({ dek: 'My own summary line.', article: null, view: 'media_only' });
  });
});

describe('"Rewrite from the original"', () => {
  it('writes Scribe’s words again and takes the mark off in the same write', async () => {
    const t = setup({}, {}, 'rewrite_original');
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    const article = t.item().article as { blocks: { text: string }[] };
    expect(article.blocks[0].text).toBe('With your note in mind: Ana is vegetarian');
    expect(article.blocks).not.toContainEqual(MINE[0]);
    expect(t.item().dek).not.toBe('My own summary line.');
    expect(t.item()).toMatchObject({ text_edited: false, rewriting: false, status: 'ready' });
    // One write holds both the new article and the cleared mark: there is no moment with one and not the other.
    const writes = t.store.log.filter((op) => op.table === 'items' && op.patch && 'text_edited' in op.patch);
    expect(writes.length).toBe(1);
    expect(writes[0].patch).toHaveProperty('article');
    expect(t.chunks().some((content) => content.includes('quokka'))).toBe(false);
  });

  it('leaves the save, its mark and its chunks as they were when the run fails, so it can be asked for again', async () => {
    const t = setup({}, { understand: async () => Promise.reject(new Error('the model answered 503')) }, 'rewrite_original');
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'failed' });
    expect(t.item()).toMatchObject({ text_edited: true, rewriting: false, status: 'ready', dek: 'My own summary line.', article: ARTICLE });
    expect(t.chunks()).toEqual(['old']);
    expect(t.store.table('job_log').find((row) => row.id === JOB)?.status).toBe('failed');
  });

  it('is not what an ordinary rewrite does, whatever else is queued for the save', async () => {
    const t = setup();
    t.store.table('job_log').push({ id: 'another-job', user_id: USER, item_id: ITEM, stage: 'rewrite_original', status: 'done' });
    await runRewrite(job, async () => t.deps);
    expect(t.item()).toMatchObject({ text_edited: true });
    expect((t.item().article as { blocks: unknown[] }).blocks).toEqual(MINE);
  });
});

describe('the reindex job', () => {
  it('chunks an edited save again without asking the model to write anything', async () => {
    let wrote = 0;
    const fake = createFakeAi();
    const t = setup({}, { understand: async (input) => ((wrote += 1), fake.understand(input)) }, 'reindex');
    expect(await runReindex(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(wrote).toBe(0);
    expect(t.item()).toMatchObject({ article: ARTICLE, dek: 'My own summary line.', status: 'ready', rewriting: false });
    expect(t.chunks()).not.toContain('old');
    expect(t.chunks().some((content) => content.includes('quokka ferry'))).toBe(true);
    // Never back to "Reading…": no write touched the status or the rewriting mark.
    expect(t.store.log.filter((op) => op.table === 'items' && op.patch && ('status' in op.patch || 'rewriting' in op.patch))).toEqual([]);
    expect(t.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('chunks an edited transcript line at its own moment', async () => {
    const raw = 'Title: Graphs\n\nTranscript:\n[0:00] Welcome to the lecture.\n[2:15] Today is Kruskal’s algorithm.';
    const t = setup({ type: 'video', raw_text: raw, text_edited: true, article: null, dek: null, view: 'transcript' }, {}, 'reindex');
    await runReindex(job, async () => t.deps);
    const chunk = t.store.table('item_chunks').find((row) => String(row.content).includes('Kruskal'));
    expect(chunk).toBeDefined();
    expect(chunk?.t_start_seconds).toBe(0);
  });

  it('does nothing while the save is being written again: that run chunks it when it is done', async () => {
    let embedded = 0;
    const fake = createFakeAi();
    const t = setup({ rewriting: true }, { embed: async (texts) => ((embedded += 1), fake.embed(texts)) }, 'reindex');
    expect(await runReindex(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(embedded).toBe(0);
    expect(t.chunks()).toEqual(['old']);
    expect(t.store.log.filter((op) => op.table === 'item_chunks')).toEqual([]);
    expect(t.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('skips a save that is gone or belongs to someone else, and marks a failure', async () => {
    const gone = setup({ deleted_at: NOW }, {}, 'reindex');
    expect(await runReindex(job, async () => gone.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    const theirs = setup({ user_id: OTHER }, {}, 'reindex');
    expect(await runReindex(job, async () => theirs.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(theirs.chunks()).toEqual(['old']);
    const down = setup({}, { embed: async () => Promise.reject(new Error('embeddings request failed with 503')) }, 'reindex');
    expect(await runReindex(job, async () => down.deps)).toEqual({ item_id: ITEM, status: 'failed' });
    expect(down.chunks()).toEqual(['old']);
    expect(down.store.table('job_log').find((row) => row.id === JOB)?.status).toBe('failed');
  });
});

// M11 and M12 together: a save's places and a save's words are each kept by their own mark
// (places.user_edited or removed_at, items.text_edited), and neither mark answers for the other.
describe('a save with both edited words and an edited place (M11 with M12)', () => {
  const place = (over: Row = {}): Row => ({
    id: 'p-1',
    item_id: ITEM,
    user_id: USER,
    ord: 0,
    merge_id: 'aaaaaaaa-0000-4000-8000-000000000001',
    name: 'The noodle bar on the corner',
    neighborhood: 'Ebisu',
    city: 'Tokyo',
    note: 'Scribe wrote this note.',
    lat: 35.64,
    lng: 139.71,
    geocode_status: 'found',
    user_edited: true,
    removed_at: null,
    created_at: '2026-12-24T15:00:00.000Z',
    ...over,
  });
  const withPlace = async (stage: string, over: Row = {}, item: Row = {}) => {
    const t = setup(item, {}, stage);
    await t.deps.db.insert('places', [place(over)]);
    return { ...t, places: () => t.store.table('places') };
  };

  it('a rewrite keeps both: the words the person left and the place they renamed', async () => {
    const t = await withPlace('rewrite');
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect((t.item().article as { blocks: unknown[] }).blocks).toEqual(MINE);
    expect(t.item().text_edited).toBe(true);
    expect(t.places()).toEqual([place()]);
  });

  it('"Rewrite from the original" lets the words go and leaves the renamed place alone', async () => {
    const t = await withPlace('rewrite_original');
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect((t.item().article as { blocks: { text: string }[] }).blocks[0].text).toBe('With your note in mind: Ana is vegetarian');
    expect(t.item().text_edited).toBe(false);
    expect(t.places()).toEqual([place()]);
  });

  it('edited words do not keep places nobody edited: those are written again from what the model finds', async () => {
    const t = await withPlace('rewrite', { user_edited: false });
    await runRewrite(job, async () => t.deps);
    expect((t.item().article as { blocks: unknown[] }).blocks).toEqual(MINE);
    // The stand-in model finds no place in this note, so the old row goes.
    expect(t.places()).toEqual([]);
  });

  it('an edited place does not keep words nobody edited', async () => {
    const t = await withPlace('rewrite', {}, { text_edited: false });
    await runRewrite(job, async () => t.deps);
    expect((t.item().article as { blocks: { text: string }[] }).blocks[0].text).toBe('With your note in mind: Ana is vegetarian');
    expect(t.places()).toEqual([place()]);
  });
});
