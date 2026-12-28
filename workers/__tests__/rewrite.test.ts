// Editing "Your context" (PRD 6.5): the article is written again around the new note while the
// save stays readable, and what the person edited by hand stays theirs.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runRewrite } from '../src/pipeline/rewrite';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-24T16:00:00.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const OLD_ARTICLE = { kicker: 'Note', headline: 'Hot pot Saturday', dek: null, source_line: 'From a note you typed, saved Dec 24', hero: null, blocks: [{ type: 'p', text: 'Old words.' }], marks: [], pages: [] };

function setup(over: Row = {}, seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}) {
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
        raw_text: 'Hot pot Saturday: two broths, one mild and one spicy.',
        context_note: 'Ana is vegetarian',
        rewriting: true,
        title: 'Hot pot Saturday',
        title_edited: false,
        dek: null,
        article: OLD_ARTICLE,
        view: 'article',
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
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' }],
    ...seed,
  });
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  return { store, deps, item: () => store.table('items')[0] };
}

describe('rewrite', () => {
  it('writes the article again with the note and leaves the save readable throughout', async () => {
    const t = setup();
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });

    const article = t.item().article as { blocks: { text: string }[] };
    expect(article.blocks[0].text).toBe('With your note in mind: Ana is vegetarian');
    expect(t.item()).toMatchObject({ status: 'ready', rewriting: false });
    // Never back to "Reading…": no write touched the status on the way.
    const statusWrites = t.store.log.filter((op) => op.table === 'items' && op.patch && 'status' in op.patch);
    expect(statusWrites).toEqual([]);
    expect(t.store.table('item_chunks').some((row) => row.id === 'old-chunk')).toBe(false);
    expect(t.store.table('item_chunks').length).toBeGreaterThan(0);
    expect(t.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('keeps a headline and actionables the person edited', async () => {
    const t = setup({ title: 'My own headline', title_edited: true }, { actionables: [{ id: 'x1', item_id: ITEM, user_id: USER, ord: 0, text: 'Buy tofu instead', user_edited: true }] });
    await runRewrite(job, async () => t.deps);
    expect(t.item().title).toBe('My own headline');
    expect((t.item().article as { headline: string }).headline).toBe('My own headline');
    expect(t.store.table('actionables')).toEqual([{ id: 'x1', item_id: ITEM, user_id: USER, ord: 0, text: 'Buy tofu instead', user_edited: true }]);
  });

  it('keeps the picture a link save opened with, and its words', async () => {
    const hero = { path: `${USER}/${ITEM}/lead.jpg`, caption: null, focus: null };
    const t = setup({
      type: 'reel',
      title: 'Tsukemen worth the queue',
      raw_text: 'Tsukemen worth the queue\n\nThree shops near Tokyo Station.\n\nRokurinsha opens at 7:30.\n\nGo before ten.',
      article: { ...OLD_ARTICLE, hero },
    });
    await runRewrite(job, async () => t.deps);
    const article = t.item().article as { hero: unknown; blocks: { text: string }[] };
    expect(t.item()).toMatchObject({ title: 'Tsukemen worth the queue', dek: 'Three shops near Tokyo Station.', view: 'article' });
    expect(article.hero).toEqual(hero);
    expect(article.blocks.map((entry) => entry.text)).toEqual(['With your note in mind: Ana is vegetarian', 'Rokurinsha opens at 7:30.', 'Go before ten.']);
  });

  it('keeps the old article and stops "Rewriting…" when the model cannot be reached', async () => {
    const t = setup({}, {}, { understand: async () => Promise.reject(new Error('responses request failed with 503')) });
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'failed' });
    expect(t.item()).toMatchObject({ status: 'ready', rewriting: false, article: OLD_ARTICLE });
    expect(t.store.table('job_log').find((row) => row.id === JOB)!.status).toBe('failed');
  });

  it('skips a save that is gone or belongs to someone else', async () => {
    const gone = setup({ deleted_at: NOW });
    expect(await runRewrite(job, async () => gone.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    const theirs = setup({ user_id: OTHER });
    expect(await runRewrite(job, async () => theirs.deps)).toEqual({ item_id: ITEM, status: 'skipped' });
    expect(theirs.item()).toMatchObject({ rewriting: true, article: OLD_ARTICLE });
  });
});
