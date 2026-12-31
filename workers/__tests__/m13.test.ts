// M13 in the worker: suggestions that follow the save, a note that re-files a save Scribe filed,
// photos combined at once (pages with their notes, a guide added to later), and the rolling
// summary of what an Area holds.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { areaSummaries } from '../src/pipeline/area-summary';
import { COMBINE_WAIT_ROUNDS, COMBINE_WAIT_SECONDS, runCombine } from '../src/pipeline/combine';
import { firstCovers } from '../src/pipeline/cover';
import { runRewrite } from '../src/pipeline/rewrite';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T16:00:00.000Z';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const ITEM = id(1);
const ONE = id(1);
const TWO = id(2);
const THREE = id(3);
const GUIDE = id(9);
const NOTE = 'friction log for my app Scribe';

const area = (n: number, name: string, emoji: string, over: Row = {}): Row => ({ id: `a000000${n}-0000-4000-8000-000000000000`, user_id: USER, name, emoji, created_by: 'user', sort: n, summary: null, summary_edited: false, deleted_at: null, ...over });
const FUN = area(3, 'Fun', '🎈');
const SCHOOL = area(1, 'School', '🎓');
const APP = area(4, 'App Notes', '📱', { summary: 'Friction logs and ideas for my app Scribe.', summary_edited: true });

const shot = (itemId: string, over: Row = {}): Row => ({
  id: itemId,
  user_id: USER,
  type: 'screenshot',
  status: 'ready',
  error: null,
  raw_text: 'Hot pot night\nSaturday at mine, 7 PM',
  context_note: null,
  rewriting: false,
  hidden_in_areas: false,
  title: 'Hot pot night groceries',
  title_edited: false,
  dek: 'Eight things to pick up before Saturday’s hot pot.',
  article: null,
  view: 'list',
  view_data: null,
  source_line: null,
  original_path: `${USER}/${itemId}/original.jpg`,
  original_mime: 'image/jpeg',
  original_name: 'Screenshot.jpg',
  original_width: 900,
  original_height: 1948,
  thumb_path: `${USER}/${itemId}/thumb.jpg`,
  source_url: null,
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});
const filed = (itemId: string, areaId: unknown, by = 'ai'): Row => ({ item_id: itemId, area_id: areaId as string, user_id: USER, assigned_by: by });
const suggestion = (over: Row = {}): Row => ({ id: 'r-old', user_id: USER, title: 'Old suggestion', due_date: null, due_time: null, status: 'suggested', created_via: 'suggestion', source_item_id: ITEM, goal_id: null, deleted_at: null, ...over });

function setup(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}) {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
      areas: [SCHOOL, FUN, APP],
      goals: [],
      items: [shot(ITEM)],
      item_areas: [filed(ITEM, FUN.id)],
      item_relations: [],
      item_chunks: [],
      actionables: [],
      places: [],
      item_goals: [],
      reminders: [],
      reminder_areas: [],
      memory_facts: [],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' }],
      ...seed,
    },
    { [`originals/${USER}/${ITEM}/original.jpg`]: new Uint8Array([1, 2, 3]) },
  );
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  const row = (itemId: string) => store.table('items').find((entry) => entry.id === itemId)!;
  const areasOf = (itemId: string) => store.table('item_areas').filter((entry) => entry.item_id === itemId).map((entry) => entry.area_id).sort();
  const summary = (areaId: unknown) => store.table('areas').find((entry) => entry.id === areaId)!.summary;
  return { store, deps, row, areasOf, summary };
}
const job = (itemId = ITEM) => ({ job_id: JOB, item_id: itemId, user_id: USER });

// ------------------------------------------------------------------ suggestions follow the save

describe('a suggestion when the save is read again', () => {
  it('is made again from what the save says now, under the same id', async () => {
    const t = setup({ reminders: [suggestion()] });
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    const reminders = t.store.table('reminders');
    expect(reminders.map((entry) => [entry.title, entry.status, entry.created_via, entry.source_item_id])).toEqual([['Buy groceries', 'suggested', 'suggestion', ITEM]]);
    // Changed where it is: a card or a save page that shows it can still add it.
    expect(reminders[0].id).toBe('r-old');
  });

  it('is dropped and not made again when the note says the save is something else', async () => {
    const t = setup({ items: [shot(ITEM, { context_note: NOTE, rewriting: true })], reminders: [suggestion({ title: 'Buy groceries' })] });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('reminders')).toEqual([]);
  });

  it('is left alone once the person added it or dismissed it, and no second one is made', async () => {
    for (const status of ['open', 'done', 'dismissed']) {
      const t = setup({ reminders: [suggestion({ status })] });
      await runRewrite(job(), async () => t.deps);
      expect(t.store.table('reminders').map((entry) => [entry.id, entry.title, entry.status]), status).toEqual([['r-old', 'Old suggestion', status]]);
    }
  });

  it('one the person wrote for this save is never taken for Scribe’s', async () => {
    const t = setup({ reminders: [suggestion({ id: 'r-mine', created_via: 'manual', status: 'open', title: 'Ask Ana' })] });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('reminders').map((entry) => entry.id)).toEqual(['r-mine']);
  });

  it('a first read leaves the suggestion triage made', async () => {
    const t = setup({ items: [shot(ITEM, { status: 'queued', title: null, raw_text: null })], reminders: [suggestion()], job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }] });
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };
    expect(await runPipeline(job(), async () => t.deps, runner)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.store.table('reminders').map((entry) => entry.id)).toEqual(['r-old']);
  });

  it('a photo that is a page of a save to come is suggested nothing', async () => {
    const t = setup({ items: [shot(ITEM, { status: 'queued', title: null, raw_text: null, hidden_in_areas: true })], job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }] });
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.row(ITEM).status).toBe('ready');
    expect(t.store.table('reminders')).toEqual([]);
  });
});

describe('a suggestion for a save the person filed before it was read', () => {
  // Triage filed it in Fun when it was captured.
  const triage = { kind: 'screenshot', areas: [{ area_id: FUN.id, confidence: 0.86 }], new_area: null, reminder: null };
  const unread = (over: Row = {}) => shot(ITEM, { status: 'queued', title: null, raw_text: null, triage, ...over });
  const ingest = [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }];
  const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };

  it('the read is told where the person put it', async () => {
    let told: unknown;
    const base = createFakeAi();
    const t = setup(
      { items: [unread()], item_areas: [filed(ITEM, SCHOOL.id, 'user')], job_log: ingest },
      { understand: async (input) => ((told = (input as { filed?: unknown }).filed), base.understand(input)) },
    );
    await runPipeline(job(), async () => t.deps, runner);
    expect(told).toEqual(['School']);
    // A save Scribe filed is not "filed by the person".
    const own = setup({ items: [unread()], job_log: ingest }, { understand: async (input) => ((told = (input as { filed?: unknown }).filed), base.understand(input)) });
    await runPipeline(job(), async () => own.deps, runner);
    expect(told).toBeUndefined();
  });

  it('triage’s suggestion goes when it does not fit where the person put the save', async () => {
    // The stand-in suggests "Buy groceries" for a save that belongs in Fun. The person put this one in School.
    const t = setup({ items: [unread()], item_areas: [filed(ITEM, SCHOOL.id, 'user')], reminders: [suggestion({ title: 'Buy groceries' })], job_log: ingest });
    expect(await runPipeline(job(), async () => t.deps, runner)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.store.table('reminders')).toEqual([]);
  });

  it('and becomes the read’s own, under the same id, when one still fits', async () => {
    // The review card may still be showing the suggestion: its id has to stay good for Add.
    const t = setup({ items: [unread()], item_areas: [filed(ITEM, FUN.id, 'user'), filed(ITEM, SCHOOL.id, 'user')], reminders: [suggestion({ title: 'Old words' })], job_log: ingest });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.title, entry.status])).toEqual([['r-old', 'Buy groceries', 'suggested']]);
  });

  it('a save Scribe was unsure about, which the person then put somewhere, was not moved: its suggestion stays', async () => {
    const unsure = { ...triage, areas: [{ area_id: FUN.id, confidence: 0.4 }] };
    const t = setup({ items: [unread({ triage: unsure })], item_areas: [filed(ITEM, SCHOOL.id, 'user')], reminders: [suggestion()], job_log: ingest });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.title])).toEqual([['r-old', 'Old suggestion']]);
    // And one the person left where Scribe put it, though they tapped its chip.
    const same = setup({ items: [unread()], item_areas: [filed(ITEM, FUN.id, 'user')], reminders: [suggestion()], job_log: ingest });
    await runPipeline(job(), async () => same.deps, runner);
    expect(same.store.table('reminders').map((entry) => [entry.id, entry.title])).toEqual([['r-old', 'Old suggestion']]);
  });

  it('one the person already added is theirs, whatever the read thinks', async () => {
    const t = setup({ items: [unread()], item_areas: [filed(ITEM, SCHOOL.id, 'user')], reminders: [suggestion({ title: 'Buy groceries', status: 'open' })], job_log: ingest });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.title, entry.status])).toEqual([['r-old', 'Buy groceries', 'open']]);
  });

  // Review round 1: the suggestion is decided by where the save is when the read ends, not by whether it moved meanwhile.
  const movedDuring = (moves: Row[][], seed: Record<string, Row[]> = {}, suggests: (Row | undefined)[] = []) => {
    const base = createFakeAi();
    const told: unknown[] = [];
    const t = setup({ items: [unread()], reminders: [suggestion({ title: 'Buy groceries' })], job_log: ingest, ...seed });
    t.deps.ai = {
      ...base,
      understand: async (input) => {
        told.push((input as { filed?: unknown }).filed ?? null);
        // The person moves the save while the model is thinking.
        const move = moves.shift();
        if (move) {
          const links = t.store.table('item_areas');
          links.splice(0, links.length, ...move);
        }
        const answer = await base.understand(input);
        const reminder = suggests[told.length - 1];
        return reminder ? { ...answer, raw: { ...(answer.raw as Row), reminder } } : answer;
      },
    };
    return { t, told };
  };

  it('an Area only added while it was being read: the suggestion still fits where the save is, and stays', async () => {
    const { t, told } = movedDuring([[filed(ITEM, FUN.id, 'user'), filed(ITEM, SCHOOL.id, 'user')]]);
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.row(ITEM).status).toBe('ready');
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.title, entry.status])).toEqual([['r-old', 'Buy groceries', 'suggested']]);
    // The read was right about where the save is, so it is not read again.
    expect(told).toEqual([null]);
  });

  it('moved away while it was being read: it is read once more, told where it is now, and that read decides', async () => {
    const { t, told } = movedDuring([[filed(ITEM, SCHOOL.id, 'user')]]);
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.row(ITEM).status).toBe('ready');
    expect(told).toEqual([null, ['School']]);
    // "Buy groceries" does not fit a save the person put in School.
    expect(t.store.table('reminders')).toEqual([]);

    // When the second read has something for School, the suggestion becomes that, under the same id.
    // A second Area added beside School during that read does not make it wrong about where the save is.
    const homework = { title: 'Hand in the worksheet', due_date: null, due_time: null };
    const kept = movedDuring([[filed(ITEM, SCHOOL.id, 'user')], [filed(ITEM, SCHOOL.id, 'user'), filed(ITEM, FUN.id, 'user')]], {}, [undefined, homework]);
    await runPipeline(job(), async () => kept.t.deps, runner);
    expect(kept.told).toEqual([null, ['School']]);
    expect(kept.t.store.table('reminders').map((entry) => [entry.id, entry.title, entry.status])).toEqual([['r-old', 'Hand in the worksheet', 'suggested']]);
  });

  it('moved away twice, during the read and during the one that followed: nobody knows, so nothing is suggested', async () => {
    const { t, told } = movedDuring([[filed(ITEM, SCHOOL.id, 'user')], [filed(ITEM, APP.id, 'user')]]);
    await runPipeline(job(), async () => t.deps, runner);
    expect(told).toEqual([null, ['School']]);
    expect(t.store.table('reminders')).toEqual([]);
    expect(t.row(ITEM).status).toBe('ready');
  });

  it('one the person added meanwhile is theirs, however the save moved', async () => {
    const { t } = movedDuring([[filed(ITEM, SCHOOL.id, 'user')]], { reminders: [suggestion({ title: 'Buy groceries', status: 'open' })] });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.status])).toEqual([['r-old', 'open']]);
  });
});

// Review round 1: a note typed on a link's card after the save was filed, and before it was read.
describe('a note that arrives before the save has been read', () => {
  const triage = { kind: 'screenshot', areas: [{ area_id: FUN.id, confidence: 0.86 }], new_area: null, reminder: null };
  const ingest = [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }];
  const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };
  const unread = (over: Row = {}) => shot(ITEM, { status: 'queued', title: null, raw_text: null, triage, context_note: NOTE, ...over });

  it('takes part in the first read: the save Scribe filed goes where the note points, and its suggestion is made again', async () => {
    const t = setup({ items: [unread({ note_changed: true })], reminders: [suggestion({ title: 'Buy groceries' })], job_log: ingest });
    expect(await runPipeline(job(), async () => t.deps, runner)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.areasOf(ITEM)).toEqual([APP.id]);
    // Groceries are not what a friction log is for.
    expect(t.store.table('reminders')).toEqual([]);
    expect(t.row(ITEM).note_changed).toBe(false);
  });

  it('typed while the model was reading: the read that follows does the same', async () => {
    const base = createFakeAi();
    const t = setup({ items: [unread({ context_note: null })], reminders: [suggestion({ title: 'Buy groceries' })], job_log: ingest });
    let calls = 0;
    t.deps.ai = {
      ...base,
      understand: async (input) => {
        // The note lands while the first read is with the model (the capture function writes both columns).
        if (calls++ === 0) Object.assign(t.row(ITEM), { context_note: NOTE, note_changed: true });
        return base.understand(input);
      },
    };
    await runPipeline(job(), async () => t.deps, runner);
    expect(calls).toBe(2);
    expect(t.areasOf(ITEM)).toEqual([APP.id]);
    expect(t.store.table('reminders')).toEqual([]);
    expect(t.row(ITEM)).toMatchObject({ status: 'ready', note_changed: false });
  });

  it('a note triage already read when it filed the save changes nothing on the first read', async () => {
    // Sent with the create: triage filed by it, and what it suggested was suggested with the note in hand.
    const t = setup({ items: [unread()], reminders: [suggestion()], job_log: ingest });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.areasOf(ITEM)).toEqual([FUN.id]);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.title])).toEqual([['r-old', 'Old suggestion']]);
  });

  it('never moves a save the person filed, and a suggestion they added stays', async () => {
    const t = setup({ items: [unread({ note_changed: true })], item_areas: [filed(ITEM, FUN.id, 'user')], reminders: [suggestion({ status: 'open' })], job_log: ingest });
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.areasOf(ITEM)).toEqual([FUN.id]);
    expect(t.store.table('reminders').map((entry) => [entry.id, entry.status])).toEqual([['r-old', 'open']]);
    expect(t.row(ITEM).note_changed).toBe(false);
  });
});

// ------------------------------------------------------------------ a note re-files the save

describe('a note changed on a ready save', () => {
  it('moves a save Scribe filed to the Area the note points at, and its added reminder follows', async () => {
    const t = setup({
      items: [shot(ITEM, { context_note: NOTE, rewriting: true, note_changed: true })],
      reminders: [suggestion({ id: 'r-added', status: 'open', title: 'Buy groceries' }), suggestion({ id: 'r-elsewhere', status: 'open', title: 'Call Ana' })],
      reminder_areas: [
        { reminder_id: 'r-added', area_id: FUN.id, user_id: USER },
        { reminder_id: 'r-elsewhere', area_id: SCHOOL.id, user_id: USER },
      ],
    });
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, APP.id)]);
    const areasOf = (reminderId: string) => t.store.table('reminder_areas').filter((entry) => entry.reminder_id === reminderId).map((entry) => entry.area_id);
    expect(areasOf('r-added')).toEqual([APP.id]);
    expect(areasOf('r-elsewhere')).toEqual([SCHOOL.id]);
    expect(t.row(ITEM)).toMatchObject({ status: 'ready', rewriting: false, note_changed: false });
  });

  it('reads the Areas in the order of the grid, so a note that names two goes by the first one there', async () => {
    // Stored Building first (a row written later can come back first), shown Sports first.
    const building = area(5, 'Building', '🏗️');
    const sports = area(2, 'Sports', '🏀');
    const t = setup({
      areas: [building, sports, SCHOOL, FUN],
      items: [shot(ITEM, { context_note: 'For the building group. Move it to my sports folder.', rewriting: true, note_changed: true })],
      item_areas: [filed(ITEM, building.id)],
    });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, sports.id)]);
  });

  it('is the only thing that files a save again: one written again for another reason stays where it is', async () => {
    // A linked chat was accepted or undone: the save is written again, and its note is the one it was filed with.
    const t = setup({ items: [shot(ITEM, { context_note: NOTE, rewriting: true })] });
    expect(await runRewrite(job(), async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, FUN.id)]);
  });

  it('never moves a save the person filed', async () => {
    const t = setup({ items: [shot(ITEM, { context_note: NOTE, rewriting: true, note_changed: true })], item_areas: [filed(ITEM, FUN.id, 'user')] });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, FUN.id, 'user')]);
  });

  it('never moves a save whose note says nothing about where it goes', async () => {
    const t = setup({ items: [shot(ITEM, { context_note: 'Ana is vegetarian.', rewriting: true, note_changed: true })] });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, FUN.id)]);
  });

  it('never makes an Area: a note about one the person does not have leaves the save where it is', async () => {
    const t = setup({ areas: [SCHOOL, FUN], items: [shot(ITEM, { context_note: NOTE, rewriting: true, note_changed: true })] });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('item_areas')).toEqual([filed(ITEM, FUN.id)]);
    expect(t.store.table('areas').map((entry) => entry.name)).toEqual(['School', 'Fun']);
  });

  it('leaves another person’s rows alone', async () => {
    const t = setup({
      items: [shot(ITEM, { context_note: NOTE, rewriting: true, note_changed: true }), shot(TWO, { user_id: OTHER })],
      item_areas: [filed(ITEM, FUN.id), { item_id: TWO, area_id: 'other-area', user_id: OTHER, assigned_by: 'ai' }],
      reminders: [suggestion({ id: 'r-theirs', user_id: OTHER, source_item_id: TWO })],
    });
    await runRewrite(job(), async () => t.deps);
    expect(t.store.table('item_areas').find((entry) => entry.item_id === TWO)).toEqual({ item_id: TWO, area_id: 'other-area', user_id: OTHER, assigned_by: 'ai' });
    expect(t.store.table('reminders').map((entry) => entry.id)).toEqual(['r-theirs']);
  });
});

// ------------------------------------------------------------------ photos combined at once

const page = (itemId: string, over: Row = {}) => shot(itemId, { status: 'ready', hidden_in_areas: true, title: 'Composer stays one line', raw_text: 'The Ask field is one line tall.', view: 'article', dek: null, ...over });
const guideRow = (over: Row = {}) => shot(GUIDE, { type: 'document', status: 'queued', title: null, dek: null, raw_text: null, article: null, view: 'article', context_note: NOTE, original_path: null, original_mime: null, original_name: null, original_width: null, original_height: null, thumb_path: null, captured_at: '2026-12-29T15:59:00.000Z', created_at: '2026-12-29T15:59:00.000Z', ...over });
const listed = (child: string, n: number): Row => ({ id: `rel-${n}`, user_id: USER, parent_item_id: GUIDE, child_item_id: child, kind: 'combined', status: 'accepted' });

function together(seed: Record<string, Row[]> = {}, ai: Partial<Ai> = {}) {
  return setup(
    {
      items: [page(ONE, { context_note: 'This should wrap', captured_at: '2026-12-29T15:00:00.001Z' }), page(TWO, { title: 'Drawer covers the list', raw_text: 'The drawer overlays the chat list.', captured_at: '2026-12-29T15:00:00.002Z' }), guideRow()],
      item_relations: [listed(ONE, 1), listed(TWO, 2)],
      item_areas: [filed(ONE, APP.id), filed(TWO, APP.id), filed(GUIDE, APP.id)],
      job_log: [{ id: JOB, user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' }],
      ...seed,
    },
    ai,
  );
}
type Pages = { label: string; item_id: string; note: string | null; path: string | null }[];
const pagesOf = (row: Row) => (row.article as { pages: Pages }).pages;

describe('photos saved together', () => {
  it('become one save with a page per photo, each photo’s note beside it', async () => {
    const t = together();
    expect(await runCombine(job(GUIDE), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect(guide).toMatchObject({ status: 'ready', type: 'document', context_note: NOTE, hidden_in_areas: false, source_line: 'From 2 sources, saved Dec 29' });
    expect(pagesOf(guide)).toEqual([
      { label: 'Screenshot: Composer stays one line', path: `${USER}/${ONE}/original.jpg`, bucket: 'originals', item_id: ONE, note: 'This should wrap' },
      { label: 'Screenshot: Drawer covers the list', path: `${USER}/${TWO}/original.jpg`, bucket: 'originals', item_id: TWO, note: null },
    ]);
    expect(guide.raw_text).toBe(
      'Source 1 of 2. Screenshot: Composer stays one line\nThe person’s note on this one: This should wrap\nThe Ask field is one line tall.\n\nSource 2 of 2. Screenshot: Drawer covers the list\nThe drawer overlays the chat list.',
    );
    // The shared context steers the guide as a note steers any save.
    expect((guide.article as { blocks: { text: string }[] }).blocks[0].text).toBe(`With your note in mind: ${NOTE}`);
    expect(t.areasOf(GUIDE)).toEqual([APP.id]);
    expect([t.row(ONE).hidden_in_areas, t.row(TWO).hidden_in_areas]).toEqual([true, true]);
    expect(t.store.table('job_log')[0]).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('waits for photos that are still being read', async () => {
    const t = together();
    Object.assign(t.row(ONE), { status: 'understanding', raw_text: null, title: null });
    Object.assign(t.row(TWO), { status: 'uploading', raw_text: null, title: null });
    const waits: [string, number][] = [];
    const runner = {
      step: <T>(_name: string, run: () => Promise<T>) => run(),
      wait: async (name: string, seconds: number) => {
        waits.push([name, seconds]);
        // The pipeline finishes one photo per wait.
        const pending = [ONE, TWO].map(t.row).find((entry) => entry.status !== 'ready');
        if (pending) Object.assign(pending, { status: 'ready', title: 'Read now', raw_text: 'Words read from the photo.' });
      },
    };
    expect(await runCombine(job(GUIDE), async () => t.deps, runner)).toEqual({ item_id: GUIDE, status: 'ready' });
    expect(waits).toEqual([
      ['combine-wait-0', COMBINE_WAIT_SECONDS],
      ['combine-wait-1', COMBINE_WAIT_SECONDS],
    ]);
    expect(pagesOf(t.row(GUIDE)).map((entry) => entry.label)).toEqual(['Screenshot: Read now', 'Screenshot: Read now']);
  });

  it('leaves out a photo that could not be read, and gives up when fewer than two are left', async () => {
    const one = together({ items: [page(ONE), page(TWO, { captured_at: '2026-12-29T15:00:00.002Z' }), page(THREE, { status: 'failed', raw_text: null, title: null }), guideRow()], item_relations: [listed(ONE, 1), listed(TWO, 2), listed(THREE, 3)] });
    expect((await runCombine(job(GUIDE), async () => one.deps)).status).toBe('ready');
    expect(pagesOf(one.row(GUIDE)).map((entry) => entry.item_id)).toEqual([ONE, TWO]);
    // The one that failed is a save of its own again, where the person can retry it.
    expect(one.row(THREE).hidden_in_areas).toBe(false);
    expect(one.store.table('item_relations').map((entry) => entry.child_item_id)).toEqual([ONE, TWO]);

    const alone = together({ items: [page(ONE, { context_note: 'This should wrap' }), page(TWO, { status: 'failed', raw_text: null }), guideRow()] });
    expect(await runCombine(job(GUIDE), async () => alone.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(alone.row(GUIDE).deleted_at).toBe(NOW);
    expect([alone.row(ONE).hidden_in_areas, alone.row(TWO).hidden_in_areas]).toEqual([false, false]);
    expect(alone.store.table('item_relations')).toEqual([]);
    // The context the photos shared is not lost with the guide.
    expect(alone.row(ONE).context_note).toBe(`${NOTE}\n\nThis should wrap`);
    expect(alone.row(TWO).context_note).toBe(NOTE);
  });

  it('gives up after its last wait when a photo never arrives, and the photos come back', async () => {
    const t = together();
    Object.assign(t.row(TWO), { status: 'uploading', raw_text: null });
    let waited = 0;
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => void waited++ };
    expect(await runCombine(job(GUIDE), async () => t.deps, runner)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(waited).toBe(COMBINE_WAIT_ROUNDS);
    expect(t.row(GUIDE).deleted_at).toBe(NOW);
    expect([t.row(ONE).hidden_in_areas, t.row(TWO).hidden_in_areas]).toEqual([false, false]);
  });

  it('is filed by the full read when its photos were filed nowhere', async () => {
    const t = together({ item_areas: [] });
    const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };
    await runCombine(job(GUIDE), async () => t.deps, runner);
    expect(t.areasOf(GUIDE)).toEqual([APP.id]);
  });

  it('gets the one suggestion its photos did not', async () => {
    const fake = createFakeAi();
    const t = together({}, { understand: async (input) => ({ ...(await fake.understand(input)), raw: { ...((await fake.understand(input)).raw as object), reminder: { title: 'Fix the composer', due_date: null, due_time: null } } }) });
    await runCombine(job(GUIDE), async () => t.deps);
    expect(t.store.table('reminders').map((entry) => [entry.source_item_id, entry.title, entry.status])).toEqual([[GUIDE, 'Fix the composer', 'suggested']]);
  });
});

// Review round 1: a page is not a save in an Area, so it is not filed, moved or painted for by itself.
describe('a photo that is a page of a save to come', () => {
  const ingest = [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }];
  const runner = { step: <T>(_name: string, run: () => Promise<T>) => run(), wait: async () => undefined };
  const unread = (over: Row = {}) => shot(ITEM, { status: 'queued', title: null, raw_text: null, ...over });

  it('is not filed by itself when triage was unsure: no Area is made for it, and it waits for the save it belongs to', async () => {
    const t = setup({ items: [unread({ hidden_in_areas: true })], item_areas: [], job_log: ingest });
    expect(await runPipeline(job(), async () => t.deps, runner)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.areasOf(ITEM)).toEqual([]);
    expect(t.store.table('areas').map((entry) => entry.name)).toEqual(['School', 'Fun', 'App Notes']);
    // The same photo as a save of its own is filed, as before.
    const own = setup({ items: [unread()], item_areas: [], job_log: ingest });
    await runPipeline(job(), async () => own.deps, runner);
    expect(own.areasOf(ITEM)).toEqual([FUN.id]);
  });

  it('is not moved out of an Area Scribe made, and that Area is not removed', async () => {
    const made = area(7, 'Hot Pot', '🍲', { created_by: 'ai' });
    const seed = (hidden: boolean) => ({ areas: [SCHOOL, FUN, APP, made], items: [unread({ hidden_in_areas: hidden })], item_areas: [filed(ITEM, made.id)], job_log: ingest });
    const t = setup(seed(true));
    await runPipeline(job(), async () => t.deps, runner);
    expect(t.areasOf(ITEM)).toEqual([made.id]);
    expect(t.store.table('areas').find((entry) => entry.id === made.id)!.deleted_at).toBeNull();
    // A save of its own in the same place is moved to the Area the full read finds, as before.
    const own = setup(seed(false));
    await runPipeline(job(), async () => own.deps, runner);
    expect(own.areasOf(ITEM)).toEqual([FUN.id]);
  });

  it('paints no cover for the Area it sits in', async () => {
    const bare = { cover_path: null, cover_status: 'none', cover_style: 'painting', cover_alternates: [], cover_focus: null, cover_job_id: null };
    const seed = (hidden: boolean) => ({ areas: [SCHOOL, { ...FUN, ...bare }, APP], items: [shot(ITEM, { hidden_in_areas: hidden })], usage_daily: [] });
    const t = setup(seed(true));
    expect(await firstCovers(job(), t.deps)).toEqual({ painted: 0 });
    expect(t.store.table('areas').find((entry) => entry.id === FUN.id)).toMatchObject({ cover_path: null, cover_status: 'none' });
    expect(t.store.table('job_log').filter((entry) => entry.stage === 'cover')).toEqual([]);
    // The same save shown in the Area gets it its first cover.
    const own = setup(seed(false));
    expect(await firstCovers(job(), own.deps)).toEqual({ painted: 1 });
  });
});

describe('photos that are saves of their own again', () => {
  const triage = { kind: 'screenshot', areas: [{ area_id: SCHOOL.id, confidence: 0.4 }], new_area: null, reminder: null };

  it('are filed where the save they were part of was, when they were filed nowhere themselves', async () => {
    // Two photos, one of which cannot be read: the guide is given up, and the photos come back.
    const t = together({
      items: [page(ONE, { triage }), page(TWO, { status: 'failed', raw_text: null, captured_at: '2026-12-29T15:00:00.002Z' }), guideRow()],
      item_areas: [filed(GUIDE, APP.id, 'user')],
    });
    expect(await runCombine(job(GUIDE), async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    expect(t.row(ONE).hidden_in_areas).toBe(false);
    expect(t.areasOf(ONE)).toEqual([APP.id]);
    // One that failed is not filed by Scribe: it shows where failed saves show, to be tried again.
    expect(t.areasOf(TWO)).toEqual([]);
  });

  it('or by what triage made of them, and in the last resort in Unsorted, never nowhere', async () => {
    const guessed = together({ items: [page(ONE, { triage }), page(TWO, { status: 'failed', raw_text: null }), guideRow()], item_areas: [] });
    await runCombine(job(GUIDE), async () => guessed.deps);
    expect(guessed.areasOf(ONE)).toEqual([SCHOOL.id]);

    const lost = together({ items: [page(ONE), page(TWO, { status: 'failed', raw_text: null }), guideRow()], item_areas: [] });
    await runCombine(job(GUIDE), async () => lost.deps);
    const unsorted = lost.store.table('areas').find((entry) => entry.name === 'Unsorted');
    expect(unsorted).toMatchObject({ user_id: USER, created_by: 'ai' });
    expect(lost.areasOf(ONE)).toEqual([unsorted!.id]);
  });

  it('keep the Areas they had', async () => {
    const t = together({ items: [page(ONE), page(TWO, { status: 'failed', raw_text: null }), guideRow()], item_areas: [filed(ONE, FUN.id), filed(GUIDE, APP.id)] });
    await runCombine(job(GUIDE), async () => t.deps);
    expect(t.areasOf(ONE)).toEqual([FUN.id]);
  });
});

describe('a save added to a guide (the shape M14 uses)', () => {
  const written = () => {
    const t = together();
    return runCombine(job(GUIDE), async () => t.deps).then(() => t);
  };
  const add = (t: Awaited<ReturnType<typeof written>>, over: Row = {}) => {
    t.store.table('items').push(page(THREE, { type: 'photo', hidden_in_areas: false, title: 'Whiteboard', raw_text: 'A third thing, added later.', context_note: 'From the whiteboard', captured_at: '2026-12-29T15:30:00.000Z', ...over }));
    t.store.table('item_relations').push(listed(THREE, 3));
    Object.assign(t.row(GUIDE), { rewriting: true });
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' });
    return { job_id: 'job-2', item_id: GUIDE, user_id: USER };
  };

  it('writes the guide again with the new page, and keeps a title the person edited', async () => {
    const t = await written();
    Object.assign(t.row(GUIDE), { title: 'My friction log', title_edited: true });
    const again = add(t);
    expect(await runCombine(again, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'ready' });
    const guide = t.row(GUIDE);
    expect(guide).toMatchObject({ status: 'ready', rewriting: false, title: 'My friction log', source_line: 'From 3 sources, saved Dec 29' });
    expect(pagesOf(guide).map((entry) => [entry.item_id, entry.note])).toEqual([
      [ONE, 'This should wrap'],
      [TWO, null],
      [THREE, 'From the whiteboard'],
    ]);
    expect(String(guide.raw_text)).toContain('A third thing, added later.');
    expect(t.row(THREE).hidden_in_areas).toBe(true);
    expect(t.store.table('job_log').find((entry) => entry.id === 'job-2')).toMatchObject({ status: 'done' });
  });

  it('when it cannot be written again, the guide stays as it was and the new save stays a save', async () => {
    const t = await written();
    const before = { title: t.row(GUIDE).title, raw: t.row(GUIDE).raw_text, blocks: JSON.stringify((t.row(GUIDE).article as { blocks: unknown[] }).blocks) };
    const again = add(t);
    t.deps.ai.understand = async () => {
      throw new Error('model unavailable');
    };
    expect(await runCombine(again, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'failed' });
    const guide = t.row(GUIDE);
    expect(guide).toMatchObject({ status: 'ready', rewriting: false, deleted_at: null, title: before.title, raw_text: before.raw });
    expect(JSON.stringify((guide.article as { blocks: unknown[] }).blocks)).toBe(before.blocks);
    expect(pagesOf(guide).map((entry) => entry.item_id)).toEqual([ONE, TWO]);
    expect(t.row(THREE).hidden_in_areas).toBe(false);
    expect(t.store.table('item_relations').map((entry) => entry.child_item_id)).toEqual([ONE, TWO]);
    expect([t.row(ONE).hidden_in_areas, t.row(TWO).hidden_in_areas]).toEqual([true, true]);
    expect(t.store.table('job_log').find((entry) => entry.id === 'job-2')).toMatchObject({ status: 'failed' });
  });

  it('a guide that is ready and not being added to is left alone, as before', async () => {
    const t = await written();
    t.store.table('job_log').push({ id: 'job-2', user_id: USER, item_id: GUIDE, stage: 'combine', status: 'queued' });
    expect(await runCombine({ job_id: 'job-2', item_id: GUIDE, user_id: USER }, async () => t.deps)).toEqual({ item_id: GUIDE, status: 'skipped' });
  });
});

// ------------------------------------------------------------------ the rolling Area summary

describe('what an Area holds', () => {
  const fresh = (over: Row = {}) => shot(ITEM, { status: 'queued', title: null, dek: null, raw_text: null, ...over });
  const ingest = { job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }] };
  const runner = () => {
    const steps: string[] = [];
    return { steps, step: <T>(name: string, run: () => Promise<T>) => (steps.push(name), run()), wait: async () => undefined };
  };

  it('is written again after a save in it finishes, from what it was and the new save', async () => {
    const t = setup({ items: [fresh()], ...ingest });
    const r = runner();
    expect(await runPipeline(job(), async () => t.deps, r)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.summary(FUN.id)).toBe('Holds: Hot pot night groceries');
    expect(t.store.table('areas').find((entry) => entry.id === FUN.id)!.summary_edited).toBe(false);
    expect(t.summary(SCHOOL.id)).toBeNull();
    // After the save is ready and filed, with the other things that cannot fail it.
    expect(r.steps.indexOf('area-summary')).toBeGreaterThan(r.steps.indexOf('settle'));
    expect(t.store.table('job_log').some((entry) => entry.stage === 'area-summary' && entry.status === 'done' && entry.user_id === USER)).toBe(true);
  });

  it('builds on the summary it had', async () => {
    const t = setup({ areas: [SCHOOL, { ...FUN, summary: 'Holds: Trivia night at The Sinclair' }, APP], items: [fresh()], ...ingest });
    const seen: unknown[] = [];
    const ai = createFakeAi();
    t.deps.ai.summarizeArea = async (input) => {
      seen.push(input);
      return ai.summarizeArea(input);
    };
    await runPipeline(job(), async () => t.deps, runner());
    expect(seen).toEqual([{ area: { name: 'Fun', emoji: '🎈' }, summary: 'Holds: Trivia night at The Sinclair', save: { title: 'Hot pot night groceries', dek: 'Eight things to pick up before Saturday’s hot pot.' }, language: 'auto' }]);
    expect(t.summary(FUN.id)).toBe('Holds: Trivia night at The Sinclair; Hot pot night groceries');
  });

  it('is never written over one the person edited, and the model is not asked', async () => {
    let asked = 0;
    const t = setup({ items: [fresh({ context_note: NOTE })], item_areas: [filed(ITEM, APP.id)], ...ingest }, { summarizeArea: async () => (asked++, { raw: { summary: 'Scribe’s words' }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } }) });
    await runPipeline(job(), async () => t.deps, runner());
    expect(t.summary(APP.id)).toBe('Friction logs and ideas for my app Scribe.');
    expect(asked).toBe(0);
  });

  it('is not written over an edit made while the model was thinking', async () => {
    const t = setup({ items: [fresh()], ...ingest });
    t.deps.ai.summarizeArea = async () => {
      Object.assign(t.store.table('areas').find((entry) => entry.id === FUN.id)!, { summary: 'Mine', summary_edited: true });
      return { raw: { summary: 'Scribe’s words' }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } };
    };
    await runPipeline(job(), async () => t.deps, runner());
    expect(t.summary(FUN.id)).toBe('Mine');
  });

  // Review round 1: two saves that finish in one Area at the same moment must both be in its line.
  it('is not written over another save’s line that landed while the model was thinking: it asks once more, from that line', async () => {
    const t = setup({ areas: [SCHOOL, { ...FUN, summary: 'Holds: Trivia night at The Sinclair' }, APP], items: [fresh()], ...ingest });
    const ai = createFakeAi();
    const seen: (string | null)[] = [];
    t.deps.ai.summarizeArea = async (input) => {
      seen.push(input.summary);
      // The other save's worker writes its line first.
      if (seen.length === 1) Object.assign(t.store.table('areas').find((entry) => entry.id === FUN.id)!, { summary: 'Holds: Trivia night at The Sinclair; Karaoke on Friday' });
      return ai.summarizeArea(input);
    };
    await runPipeline(job(), async () => t.deps, runner());
    expect(seen).toEqual(['Holds: Trivia night at The Sinclair', 'Holds: Trivia night at The Sinclair; Karaoke on Friday']);
    expect(t.summary(FUN.id)).toBe('Holds: Trivia night at The Sinclair; Karaoke on Friday; Hot pot night groceries');
  });

  it('gives way when the line changes a second time: the other save’s words stand, and the next save here catches up', async () => {
    const t = setup({ areas: [SCHOOL, { ...FUN, summary: null }, APP], items: [fresh()], ...ingest });
    const ai = createFakeAi();
    let asked = 0;
    t.deps.ai.summarizeArea = async (input) => {
      asked += 1;
      Object.assign(t.store.table('areas').find((entry) => entry.id === FUN.id)!, { summary: `Holds: Other save ${asked}` });
      return ai.summarizeArea(input);
    };
    expect(await runPipeline(job(), async () => t.deps, runner())).toEqual({ item_id: ITEM, status: 'ready' });
    expect(asked).toBe(2);
    expect(t.summary(FUN.id)).toBe('Holds: Other save 2');
  });

  it('a first line is written only where there is still none', async () => {
    const t = setup({ items: [fresh()], ...ingest });
    const ai = createFakeAi();
    let asked = 0;
    t.deps.ai.summarizeArea = async (input) => {
      if (asked++ === 0) Object.assign(t.store.table('areas').find((entry) => entry.id === FUN.id)!, { summary: 'Holds: Karaoke on Friday' });
      return ai.summarizeArea(input);
    };
    await runPipeline(job(), async () => t.deps, runner());
    expect(t.summary(FUN.id)).toBe('Holds: Karaoke on Friday; Hot pot night groceries');
  });

  it('a summary that cannot be written does not fail the save', async () => {
    const t = setup({ items: [fresh()], ...ingest }, { summarizeArea: async () => Promise.reject(new Error('model unavailable')) });
    expect(await runPipeline(job(), async () => t.deps, runner())).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.summary(FUN.id)).toBeNull();
    expect(t.row(ITEM).status).toBe('ready');
  });

  it('covers the save’s own Areas only: at most two, never a page of a guide, never another person’s', async () => {
    const theirs = area(8, 'Fun', '🎈', { user_id: OTHER });
    const t = setup({ areas: [SCHOOL, FUN, APP, theirs], item_areas: [filed(ITEM, FUN.id), filed(ITEM, SCHOOL.id), { item_id: ITEM, area_id: theirs.id, user_id: OTHER, assigned_by: 'ai' }] });
    expect(await areaSummaries(job(), t.deps)).toEqual({ areas: 2 });
    expect([t.summary(FUN.id), t.summary(SCHOOL.id), t.summary(theirs.id)]).toEqual(['Holds: Hot pot night groceries', 'Holds: Hot pot night groceries', null]);

    const hidden = setup({ items: [shot(ITEM, { hidden_in_areas: true })] });
    expect(await areaSummaries(job(), hidden.deps)).toEqual({ areas: 0 });
    expect(hidden.summary(FUN.id)).toBeNull();
  });

  it('a guide tells its Area what it holds once it is written', async () => {
    const t = together({ areas: [SCHOOL, FUN, { ...APP, summary: null, summary_edited: false }] });
    await runCombine(job(GUIDE), async () => t.deps);
    expect(String(t.summary(APP.id))).toMatch(/^Holds: .+/);
  });

  it('reaches the full read: the model sees what each Area holds', async () => {
    const t = setup({ items: [fresh()], ...ingest });
    const seen: { name: string; summary?: string | null }[][] = [];
    const ai = createFakeAi();
    t.deps.ai.understand = async (input) => {
      seen.push(input.areas.map((entry) => ({ name: entry.name, summary: entry.summary })));
      return ai.understand(input);
    };
    await runPipeline(job(), async () => t.deps, runner());
    expect(seen[0]).toContainEqual({ name: 'App Notes', summary: 'Friction logs and ideas for my app Scribe.' });
  });
});
