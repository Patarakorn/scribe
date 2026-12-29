// M8: a PDF of slides becomes a deck (PRD 7.4). Its pages are drawn in the ingest worker, two
// sizes each, and notes are written for every page in batches of ten.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { DECK_BATCH, pagePaths } from '@scribe/shared/deck';
import { DeckData } from '@scribe/shared/understand';
import { beforeAll, describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import type { PdfReader } from '../src/pdf/pages';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runRewrite } from '../src/pipeline/rewrite';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, DeckNotesCall, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';
import { testPdfReader } from './helpers/pdf';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const SCHOOL = 'a0000001-0000-4000-8000-000000000000';
const NOW = '2026-12-29T15:00:30.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const ORIGINAL = `${USER}/${ITEM}/original.pdf`;

const fixture = (path: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../fixtures/${path}`, import.meta.url))));
const LECTURE = fixture('m8/lecture-14-island-biogeography.pdf');
const PORTRAIT = fixture('m7/pm-interview-guide.pdf');

const document = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'document',
  status: 'queued',
  error: null,
  raw_text: null,
  context_note: null,
  title: null,
  title_edited: false,
  view: null,
  view_data: null,
  thumb_path: null,
  original_path: ORIGINAL,
  original_mime: 'application/pdf',
  original_name: 'Lecture 14.pdf',
  original_width: null,
  original_height: null,
  source_url: null,
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

/**
 * The real reader for everything but the drawing: pages are counted, measured and read from the
 * file, and every picture is the same few bytes. Drawing sixty pages for real is done once, below.
 */
const PICTURE = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), width: 1600, height: 900 };
const quickReader: PdfReader = {
  open: async (bytes) => {
    const doc = await testPdfReader.open(bytes);
    return { ...doc, render: async () => PICTURE };
  },
};

function setup(options: { file?: Uint8Array; ai?: Partial<Ai>; pdf?: PdfReader | null; item?: Row; strict?: boolean } = {}) {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: [{ id: SCHOOL, user_id: USER, name: 'School', emoji: '🎓', created_by: 'user', sort: 0, deleted_at: null }],
      items: [document(options.item)],
      item_areas: [{ item_id: ITEM, area_id: SCHOOL, user_id: USER, assigned_by: 'ai' }],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
    },
    { [`originals/${ORIGINAL}`]: options.file ?? LECTURE },
  );
  const fake = createFakeAi();
  // Every batch of slides the model was asked about, kept here so a test can count them.
  const asked: DeckNotesCall[] = [];
  const ai: Ai = {
    ...fake,
    deckNotes: (input) => {
      asked.push(input);
      return (options.ai?.deckNotes ?? fake.deckNotes)(input);
    },
    ...Object.fromEntries(Object.entries(options.ai ?? {}).filter(([name]) => name !== 'deckNotes')),
  };
  const deps: PipelineDeps = { db: store.db, ai, links: createFakeResolver(), now: () => NOW, ...(options.pdf === null ? {} : { pdf: options.pdf ?? quickReader }) };
  const steps: string[] = [];
  class StepFailed extends Error {}
  const runner = {
    step: async <T>(name: string, fn: () => Promise<T>) => {
      steps.push(name);
      if (!options.strict) return fn();
      // As the durable function does: a step that throws ends as one kind of error once its tries are spent.
      try {
        return await fn();
      } catch (error) {
        throw new StepFailed((error as Error).message);
      }
    },
    wait: async () => undefined,
    ...(options.strict ? { isStageFailure: (error: unknown) => error instanceof StepFailed } : {}),
  };
  const run = () => runPipeline(job, async () => deps, runner);
  const saved = () => store.table('items').find((row) => row.id === ITEM)!;
  return { ...store, ai, asked, deps, run, saved, steps };
}

describe('a PDF of slides', () => {
  // The whole thing for real, once: sixty pages drawn by PDFium, three sizes each.
  let real: ReturnType<typeof setup>;
  let outcome: unknown;
  beforeAll(async () => {
    real = setup({ pdf: testPdfReader });
    outcome = await real.run();
  }, 60_000);

  it('opens as a deck of sixty pages, each with its two pictures and a note', async () => {
    const t = real;
    expect(outcome).toEqual({ item_id: ITEM, status: 'ready' });

    const saved = t.saved();
    expect(saved).toMatchObject({ status: 'ready', view: 'deck', title: 'Lecture 14: Island biogeography' });
    const deck = DeckData.parse(saved.view_data);
    expect(deck.page_count).toBe(60);
    expect(deck.key_points).toHaveLength(4);
    expect(deck.pages.map((page) => page.n)).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
    for (const page of deck.pages) {
      const paths = pagePaths(USER, ITEM, page.n);
      expect(page.image_path).toBe(paths.image);
      expect(page.thumb_path).toBe(paths.thumb);
      expect(page.title.length).toBeGreaterThan(0);
      expect(page.notes.length).toBeGreaterThan(20);
      expect([page.width, page.height]).toEqual([1600, 900]);
      // Both pictures are really there, and they are JPEGs.
      for (const path of [paths.image, paths.thumb]) expect([...t.files[`derived/${path}`].subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      // The page is a real drawing and the strip's picture is a much smaller one.
      expect(t.files[`derived/${paths.image}`].length).toBeGreaterThan(20_000);
      expect(t.files[`derived/${paths.thumb}`].length).toBeLessThan(t.files[`derived/${paths.image}`].length / 4);
    }
    expect(deck.pages[15]).toMatchObject({ title: 'Equilibrium', terms: ['equilibrium number'] });
    expect(deck.pages[15].notes).toContain('The species change. The number does not.');
    // The first slide is the save's thumbnail in lists and the gallery.
    expect(saved.thumb_path).toBe(`${USER}/${ITEM}/thumb.jpg`);
    expect(t.files[`derived/${USER}/${ITEM}/thumb.jpg`]).toBeDefined();
    // The article is still written, and the slides' actionables are kept.
    expect((saved.article as { blocks: unknown[] }).blocks.length).toBeGreaterThan(0);
    expect(t.table('actionables')).toHaveLength(3);
  });

  it('draws twenty pages a step and writes notes ten pages at a time, before the save is ready', async () => {
    const t = real;
    expect(t.steps.slice(0, 9)).toEqual(['extract', 'understand', 'deck-render-0', 'deck-render-1', 'deck-render-2', 'deck-notes-0', 'deck-notes-1', 'deck-finish', 'embed']);
    expect(t.asked).toHaveLength(6);
    for (const call of t.asked) {
      expect(call.pages).toHaveLength(DECK_BATCH);
      expect(call.pageCount).toBe(60);
      expect(call.title).toBe('Lecture 14: Island biogeography');
      // The model is shown each page: its words and its picture.
      expect(call.pages.every((page) => page.text.length > 0 && page.image && page.image.length > 1000)).toBe(true);
    }
    expect(t.asked.flatMap((call) => call.pages.map((page) => page.n)).sort((a, b) => a - b)).toEqual(Array.from({ length: 60 }, (_, index) => index + 1));
    // Each step says what it did in the job log, and names no page's words there.
    const logged = t.table('job_log').filter((row) => String(row.stage).startsWith('deck'));
    expect(logged.map((row) => row.stage)).toEqual(['deck-render', 'deck-render', 'deck-render', 'deck-notes', 'deck-notes']);
  });

  it('can run a step twice and leave the same deck', async () => {
    const t = setup();
    await t.run();
    const before = JSON.stringify(t.saved().view_data);
    const { deckRender, deckNotes, deckFinish } = await import('../src/pipeline/deck');
    await deckRender(job, t.deps, 1);
    await deckNotes(job, t.deps, 0);
    await deckFinish(job, t.deps);
    expect(JSON.stringify(t.saved().view_data)).toBe(before);
  });

  it('shows the first 120 pages of a longer one', async () => {
    const picture = { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0x00]), width: 1600, height: 900 };
    const long: PdfReader = {
      open: async () => ({ pageCount: 130, size: () => ({ width: 960, height: 540 }), text: (page) => `Slide ${page}\nWords on slide ${page}.`, render: async () => picture, close: () => undefined }),
    };
    const t = setup({ pdf: long });
    await t.run();
    const deck = DeckData.parse(t.saved().view_data);
    expect(deck.page_count).toBe(120);
    expect(deck.pages).toHaveLength(120);
    expect(t.files[`derived/${pagePaths(USER, ITEM, 120).image}`]).toBeDefined();
    expect(t.files[`derived/${pagePaths(USER, ITEM, 121).image}`]).toBeUndefined();
    expect(t.asked).toHaveLength(12);
    expect(t.steps.filter((step) => step.startsWith('deck-render'))).toHaveLength(6);
    expect(t.steps.filter((step) => step.startsWith('deck-notes'))).toHaveLength(3);
  });

  it('gives a page the model skipped a note from its own words', async () => {
    const fake = createFakeAi();
    const t = setup({ ai: { deckNotes: async (input) => ({ ...(await fake.deckNotes(input)), raw: { pages: [] } }) } });
    await t.run();
    const deck = DeckData.parse(t.saved().view_data);
    expect(deck.pages).toHaveLength(60);
    expect(deck.pages[1]).toMatchObject({ title: 'Why islands?', terms: [] });
    expect(deck.pages.every((page) => page.notes.length > 0)).toBe(true);
  });

  it('stays readable as an article when the deck cannot be made', async () => {
    const t = setup({ strict: true, ai: { deckNotes: async () => Promise.reject(new Error('model unavailable')) } });
    expect(await t.run()).toEqual({ item_id: ITEM, status: 'ready' });
    const saved = t.saved();
    expect(saved).toMatchObject({ status: 'ready', view: 'article', view_data: null, title: 'Lecture 14: Island biogeography' });
    expect(t.steps).toContain('deck-fallback');
    expect(t.steps.indexOf('deck-fallback')).toBeLessThan(t.steps.indexOf('embed'));
    // The pictures drawn for a deck nobody will see are not left behind.
    expect(Object.keys(t.files).filter((path) => /page-\d+/.test(path))).toEqual([]);
  });

  it('is not made from a PDF of ordinary pages', async () => {
    const t = setup({ file: PORTRAIT });
    await t.run();
    expect(t.saved()).toMatchObject({ status: 'ready', view: 'article', view_data: null });
    expect(t.steps.some((step) => step.startsWith('deck'))).toBe(false);
    expect(t.asked).toHaveLength(0);
  });

  it('is not made where pages cannot be drawn', async () => {
    const t = setup({ pdf: null });
    await t.run();
    expect(t.saved()).toMatchObject({ status: 'ready', view: 'article' });
    expect(t.steps.some((step) => step.startsWith('deck'))).toBe(false);
  });

  it('is still read when the file cannot be opened as a PDF at all', async () => {
    const broken: PdfReader = { open: async () => Promise.reject(new Error('not a PDF')) };
    const t = setup({ pdf: broken });
    await t.run();
    expect(t.saved()).toMatchObject({ status: 'ready', view: 'article' });
  });

  it('keeps its pages and notes when the article is written again', async () => {
    const t = setup();
    await t.run();
    const before = DeckData.parse(t.saved().view_data);
    t.table('items')[0].context_note = 'For the final on the 28th.';
    t.table('job_log').push({ id: 'rewrite-1', user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' });
    const notesBefore = t.asked.length;
    expect(await runRewrite({ ...job, job_id: 'rewrite-1' }, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    const after = t.saved();
    expect(after.view).toBe('deck');
    expect(DeckData.parse(after.view_data).pages).toEqual(before.pages);
    expect(t.asked.length).toBe(notesBefore);
    expect(JSON.stringify(after.article)).toContain('For the final on the 28th.');
  });

  it('never becomes a deck with no pages when only the article is written again', async () => {
    // A save that was read before decks existed: it has its text and its article, and no pages.
    const t = setup({ item: { status: 'ready', view: 'article', raw_text: 'Page 1\nIsland biogeography\nThe title slide.\nPage 2\nWhy islands?\nIslands are natural experiments.\nPage 3\nThree kinds of island\nOceanic islands start empty.' } });
    t.table('job_log').push({ id: 'rewrite-1', user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' });
    await runRewrite({ ...job, job_id: 'rewrite-1' }, async () => t.deps);
    expect(t.saved().view).toBe('article');
    expect(t.saved().view_data).toBeNull();
  });
});
