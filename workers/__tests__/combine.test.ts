// The `combine` job (PRD 10.4): one guide written from several saves. The sources stay where
// they are until the guide is ready, and come back untouched if it cannot be written.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runCombine } from '../src/pipeline/combine';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T16:00:00.000Z';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const DOC = id(1);
const NOTES = id(2);
const PAGE = id(3);
const GUIDE = id(9);
const job = { job_id: JOB, item_id: GUIDE, user_id: USER };

const source = (itemId: string, over: Row): Row => ({
  id: itemId,
  user_id: USER,
  status: 'ready',
  dek: null,
  context_note: null,
  title_edited: false,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  thumb_path: null,
  source_url: null,
  triage: null,
  hidden_in_areas: false,
  deleted_at: null,
  created_at: '2026-12-01T15:00:00.000Z',
  ...over,
});

function setup(over: { items?: Row[]; relations?: Row[]; ai?: Partial<Ai> } = {}) {
  const accepted = (parent: string, child: string, n: number): Row => ({ id: `rel-${n}`, user_id: USER, parent_item_id: parent, child_item_id: child, kind: 'combined', status: 'accepted', reason: 'Same topic' });
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [{ id: 'a0000005-0000-4000-8000-000000000000', user_id: USER, name: 'Career', emoji: '💼', created_by: 'user', sort: 0, deleted_at: null }],
    goals: [],
    items: over.items ?? [
      source(DOC, { type: 'document', title: 'PM Interview Guide', raw_text: 'PM interview guide: frameworks first.', original_mime: 'application/pdf', original_path: `${USER}/${DOC}/original.pdf`, captured_at: '2026-11-20T15:00:00.000Z' }),
      source(NOTES, { type: 'note', title: 'Class notes, week 9', raw_text: 'PM interview class notes: metric trees.', captured_at: '2026-11-28T15:00:00.000Z' }),
      source(PAGE, { type: 'photo', title: 'Handwritten page', raw_text: 'PM interview page: the circled line.', original_mime: 'image/jpeg', original_path: `${USER}/${PAGE}/original.jpg`, thumb_path: `${USER}/${PAGE}/thumb.jpg`, captured_at: '2026-12-03T15:00:00.000Z' }),
      source(GUIDE, { type: 'document', status: 'queued', title: null, raw_text: null, article: null, view: 'article', captured_at: '2026-12-29T15:59:00.000Z', created_at: '2026-12-29T15:59:00.000Z' }),
    ],
    item_relations: over.relations ?? [
      // The proposal that was accepted, and the guide's own list of sources.
      accepted(PAGE, DOC, 1),
      accepted(PAGE, NOTES, 2),
      accepted(GUIDE, DOC, 3),
      accepted(GUIDE, NOTES, 4),
      accepted(GUIDE, PAGE, 5),
    ],
    item_areas: [{ item_id: GUIDE, area_id: 'a0000005-0000-4000-8000-000000000000', user_id: USER, assigned_by: 'ai' }],
    item_chunks: [],
    actionables: [],
    places: [],
    item_goals: [],
    reminders: [],
    job_log: [{ id: JOB, user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' }],
  });
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...over.ai }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  return { store, deps, row };
}

describe('combine', () => {
  it('writes one guide from the sources, oldest first, and lists them as its pages', async () => {
    const t = setup();
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });

    const guide = t.row(GUIDE);
    expect(guide).toMatchObject({ status: 'ready', type: 'document', view: 'article', title: 'Your PM interview guide, in one place', source_line: 'From 3 sources, saved Nov 20 to Dec 3' });
    expect(guide.raw_text).toBe(
      'Source 1 of 3. PDF: PM Interview Guide\nPM interview guide: frameworks first.\n\nSource 2 of 3. Note: Class notes, week 9\nPM interview class notes: metric trees.\n\nSource 3 of 3. Photo: Handwritten page\nPM interview page: the circled line.',
    );
    const article = guide.article as { source_line: string; pages: unknown[]; hero: { path: string } | null; blocks: { text?: string }[] };
    expect(article.source_line).toBe('From 3 sources, saved Nov 20 to Dec 3');
    expect(article.pages).toEqual([
      { label: 'PDF: PM Interview Guide', path: null, bucket: null, item_id: DOC, note: null },
      { label: 'Note: Class notes, week 9', path: null, bucket: null, item_id: NOTES, note: null },
      { label: 'Photo: Handwritten page', path: `${USER}/${PAGE}/original.jpg`, bucket: 'originals', item_id: PAGE, note: null },
    ]);
    // The guide opens with the first picture among its sources.
    expect(article.hero?.path).toBe(`${USER}/${PAGE}/original.jpg`);
    expect(article.blocks.some((block) => block.text?.includes('metric trees'))).toBe(true);
    expect(t.store.table('item_chunks').filter((chunk) => chunk.item_id === GUIDE && chunk.user_id === USER).length).toBeGreaterThan(0);
    expect(t.store.table('job_log').find((entry) => entry.id === JOB)).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('hides the sources from Areas only once the guide is ready', async () => {
    const t = setup();
    const seen: unknown[] = [];
    const ai = createFakeAi();
    t.deps.ai.understand = async (input) => {
      seen.push(t.row(DOC).hidden_in_areas, t.row(PAGE).hidden_in_areas);
      expect(input.combined).toBe(3);
      return ai.understand(input);
    };
    await runCombine(job, async () => t.deps);
    expect(seen).toEqual([false, false]);
    expect([DOC, NOTES, PAGE].map((itemId) => t.row(itemId).hidden_in_areas)).toEqual([true, true, true]);
    expect(t.row(GUIDE).hidden_in_areas).toBe(false);
    // The sources are kept as they were: nothing about them is rewritten or removed.
    expect(t.row(DOC)).toMatchObject({ title: 'PM Interview Guide', status: 'ready', deleted_at: null });
  });

  it('puts everything back when the guide cannot be written', async () => {
    const t = setup({
      ai: {
        understand: async () => {
          throw new Error('model unavailable');
        },
      },
    });
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(t.row(GUIDE).deleted_at).toBe(NOW);
    expect([DOC, NOTES, PAGE].map((itemId) => t.row(itemId).hidden_in_areas)).toEqual([false, false, false]);
    const relations = t.store.table('item_relations').map((entry) => [entry.parent_item_id, entry.child_item_id, entry.status]);
    // The guide's own rows are gone and the proposal is on offer again.
    expect(relations).toEqual([
      [PAGE, DOC, 'proposed'],
      [PAGE, NOTES, 'proposed'],
    ]);
    expect(t.store.table('job_log').find((entry) => entry.id === JOB)).toMatchObject({ status: 'failed' });
  });

  it('gives up cleanly when a source was deleted in the meantime', async () => {
    const t = setup();
    Object.assign(t.row(DOC), { deleted_at: NOW });
    Object.assign(t.row(NOTES), { deleted_at: NOW });
    expect(await runCombine(job, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(t.row(GUIDE).deleted_at).toBe(NOW);
    expect(t.row(PAGE).hidden_in_areas).toBe(false);
  });

  it('skips a guide that is gone, was already written, or is not the caller’s', async () => {
    const gone = setup();
    Object.assign(gone.row(GUIDE), { deleted_at: NOW });
    expect(await runCombine(job, async () => gone.deps)).toEqual({ item_id: GUIDE, status: 'skipped' });

    const again = setup();
    await runCombine(job, async () => again.deps);
    const writes = again.store.log.length;
    expect(await runCombine(job, async () => again.deps)).toEqual({ item_id: GUIDE, status: 'skipped' });
    expect(again.store.log.slice(writes).some((op) => op.op === 'update' && op.table === 'items')).toBe(false);

    const theirs = setup();
    expect(await runCombine({ ...job, user_id: OTHER }, async () => theirs.deps)).toEqual({ item_id: GUIDE, status: 'skipped' });
    expect(theirs.row(DOC).hidden_in_areas).toBe(false);
  });
});
