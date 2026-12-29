// The relate stage (PRD 10.3, 10.4): after a save is read, Scribe looks for saves it overlaps and
// proposes combining or linking them. Nothing is merged here: it only writes proposals.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { relate } from '../src/pipeline/relate';
import { runPipeline } from '../src/pipeline/run';
import type { Ai, PipelineDeps, Row } from '../src/pipeline/types';
import { memory, type Rpc } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T16:00:00.000Z';
const id = (n: number) => `3fa85f64-5717-4562-b3fc-2c963f66af${String(n).padStart(2, '0')}`;
const GUIDE = id(1);
const NOTES = id(2);
const PAGE = id(3);
const VIDEO = id(4);
const CHAT = id(5);
const job = { job_id: JOB, item_id: PAGE, user_id: USER };

const item = (itemId: string, title: string, over: Row = {}): Row => ({
  id: itemId,
  user_id: USER,
  type: 'note',
  status: 'ready',
  title,
  dek: null,
  raw_text: title,
  article: { kicker: null, headline: title, dek: null, source_line: null, hero: null, blocks: [], marks: [], pages: [] },
  hidden_in_areas: false,
  captured_at: '2026-12-01T15:00:00.000Z',
  created_at: '2026-12-01T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

/** The database's answer to "what is near this save": every other save of the caller, nearest first. */
const nearest =
  (order: string[]): Rpc =>
  (args) => {
    expect(args.p_user_id).toBe(USER);
    return order.filter((entry) => entry !== args.p_item_id).map((entry, index) => ({ item_id: entry, similarity: 0.9 - index * 0.05 }));
  };

function setup(seed: Record<string, Row[]> = {}, order = [GUIDE, NOTES, PAGE, VIDEO, CHAT], ai: Partial<Ai> = {}) {
  const store = memory(
    {
      profiles: [{ id: USER, timezone: 'America/New_York', settings: {} }],
      items: [
        item(GUIDE, 'PM interview guide', { type: 'document', captured_at: '2026-11-20T15:00:00.000Z' }),
        item(NOTES, 'PM interview class notes, week 9', { type: 'document', captured_at: '2026-11-28T15:00:00.000Z' }),
        item(PAGE, 'PM interview handwritten page', { type: 'photo', captured_at: '2026-12-03T15:00:00.000Z' }),
        item(VIDEO, 'What an agent harness actually does', { type: 'video', captured_at: '2026-12-15T15:00:00.000Z' }),
        item(CHAT, 'Does the agent harness actually need approvals', { type: 'chat', captured_at: '2026-12-16T15:00:00.000Z' }),
      ],
      item_relations: [],
      job_log: [],
      ...seed,
    },
    {},
    { related_items: nearest(order) },
  );
  const deps: PipelineDeps = { db: store.db, ai: { ...createFakeAi(), ...ai }, links: createFakeResolver(), now: () => NOW };
  const relations = () => store.table('item_relations').map(({ parent_item_id, child_item_id, kind, status, reason }) => ({ parent_item_id, child_item_id, kind, status, reason }));
  return { store, deps, relations };
}

describe('relate', () => {
  it('shows the model how the save and each candidate begin', async () => {
    const asked: Parameters<Ai['relate']>[0][] = [];
    const chunk = (item_id: string, ord: number, content: string, user_id = USER): Row => ({ item_id, user_id, ord, content });
    const t = setup(
      {
        item_chunks: [
          chunk(CHAT, 0, 'You: In the agent harness talk, the loop was the model proposes an action.'),
          chunk(CHAT, 1, 'Claude: Both, and they do different jobs.'),
          chunk(VIDEO, 0, 'Notes from a talk about what an agent harness does. ' + 'x'.repeat(900)),
          chunk(VIDEO, 0, 'Somebody else’s words', OTHER),
        ],
      },
      [VIDEO, CHAT],
      { relate: async (input) => (asked.push(input), { raw: { combine: [], combine_reason: null, link: 's1', link_reason: 'You asked an AI about this' }, usage: { model: 'test', input_tokens: 1, output_tokens: 1 } }) },
    );
    expect(await relate({ ...job, item_id: CHAT }, t.deps)).toEqual({ proposed: 1 });
    expect(asked[0].save.excerpt).toBe('You: In the agent harness talk, the loop was the model proposes an action.');
    expect(asked[0].candidates[0].excerpt).toMatch(/^Notes from a talk about what an agent harness does\. x+$/);
    expect(asked[0].candidates[0].excerpt!.length).toBeLessThanOrEqual(400);
  });

  it('proposes combining the three PM saves, on the newest of them', async () => {
    const t = setup();
    expect(await relate(job, t.deps)).toEqual({ proposed: 2 });
    expect(t.relations()).toEqual([
      { parent_item_id: PAGE, child_item_id: GUIDE, kind: 'combined', status: 'proposed', reason: 'Same topic as your other PM interview saves' },
      { parent_item_id: PAGE, child_item_id: NOTES, kind: 'combined', status: 'proposed', reason: 'Same topic as your other PM interview saves' },
    ]);
    expect(t.store.table('item_relations').every((row) => row.user_id === USER)).toBe(true);
    expect(t.store.table('job_log').some((row) => row.stage === 'relate' && row.status === 'done' && row.item_id === PAGE)).toBe(true);
  });

  it('hangs the proposal on the newest save even when an older one is the one being read', async () => {
    const t = setup();
    await relate({ ...job, item_id: GUIDE }, t.deps);
    expect(t.relations().map((row) => [row.parent_item_id, row.child_item_id])).toEqual([
      [PAGE, GUIDE],
      [PAGE, NOTES],
    ]);
  });

  it('replaces an earlier, smaller proposal among the same saves', async () => {
    const t = setup({ item_relations: [{ id: 'old', user_id: USER, parent_item_id: NOTES, child_item_id: GUIDE, kind: 'combined', status: 'proposed', reason: 'Same class' }] });
    await relate(job, t.deps);
    expect(t.relations().map((row) => [row.parent_item_id, row.child_item_id, row.status])).toEqual([
      [PAGE, GUIDE, 'proposed'],
      [PAGE, NOTES, 'proposed'],
    ]);
  });

  it('folds an earlier offer between two of the saves into one offer, on the newest save', async () => {
    // The guide and the class notes were read at the same moment and offered to each other; the page only sees the class notes.
    const t = setup({ item_relations: [{ id: 'p1', user_id: USER, parent_item_id: NOTES, child_item_id: GUIDE, kind: 'combined', status: 'proposed', reason: 'Same topic' }] }, [NOTES, PAGE]);
    expect(await relate(job, t.deps)).toEqual({ proposed: 2 });
    expect(t.relations().map((row) => [row.parent_item_id, row.child_item_id, row.status])).toEqual([
      [PAGE, GUIDE, 'proposed'],
      [PAGE, NOTES, 'proposed'],
    ]);
  });

  it('ends as one offer when another save’s stage writes its own at the same moment', async () => {
    const LATER = id(6);
    const t = setup({
      items: [
        item(GUIDE, 'PM interview guide', { type: 'document', captured_at: '2026-11-20T15:00:00.000Z' }),
        item(NOTES, 'PM interview class notes, week 9', { type: 'document', captured_at: '2026-11-28T15:00:00.000Z' }),
        item(PAGE, 'PM interview handwritten page', { type: 'photo', captured_at: '2026-12-03T15:00:00.000Z' }),
        item(LATER, 'PM interview mock round', { captured_at: '2026-12-05T15:00:00.000Z' }),
      ],
    }, [GUIDE, NOTES, PAGE]);
    // The other stage's row lands just after this one has written its own.
    const insert = t.deps.db.insert.bind(t.deps.db);
    let raced = false;
    t.deps.db.insert = async (table, rows, options) => {
      await insert(table, rows, options);
      if (table === 'item_relations' && !raced) {
        raced = true;
        await insert('item_relations', { user_id: USER, parent_item_id: LATER, child_item_id: NOTES, kind: 'combined', status: 'proposed', reason: 'Same topic' });
      }
    };
    await relate(job, t.deps);
    expect(t.relations().map((row) => [row.parent_item_id, row.child_item_id, row.status])).toEqual([
      [LATER, GUIDE, 'proposed'],
      [LATER, NOTES, 'proposed'],
      [LATER, PAGE, 'proposed'],
    ]);
  });

  it('does not fold in a save the person already declined to combine with one of them', async () => {
    const t = setup(
      {
        item_relations: [
          { id: 'p1', user_id: USER, parent_item_id: NOTES, child_item_id: GUIDE, kind: 'combined', status: 'proposed', reason: 'Same topic' },
          { id: 'd1', user_id: USER, parent_item_id: PAGE, child_item_id: GUIDE, kind: 'combined', status: 'declined', reason: null },
        ],
      },
      [NOTES, PAGE],
    );
    expect(await relate(job, t.deps)).toEqual({ proposed: 0 });
    expect(t.relations().map((row) => [row.parent_item_id, row.child_item_id, row.status])).toEqual([
      [NOTES, GUIDE, 'proposed'],
      [PAGE, GUIDE, 'declined'],
    ]);
  });

  it('proposes linking a chat to the video it is about, with the video as the save that gains', async () => {
    const t = setup();
    expect(await relate({ ...job, item_id: CHAT }, t.deps)).toEqual({ proposed: 1 });
    expect(t.relations()).toEqual([{ parent_item_id: VIDEO, child_item_id: CHAT, kind: 'linked', status: 'proposed', reason: 'You asked an AI about this' }]);
    // Read from the video's side, the same pair is not proposed twice.
    expect(await relate({ ...job, item_id: VIDEO }, t.deps)).toEqual({ proposed: 0 });
    expect(t.relations()).toHaveLength(1);
  });

  it('never offers again what was turned down, in either direction', async () => {
    const t = setup({
      item_relations: [
        { id: 'd1', user_id: USER, parent_item_id: GUIDE, child_item_id: PAGE, kind: 'combined', status: 'declined', reason: null },
        { id: 'd2', user_id: USER, parent_item_id: PAGE, child_item_id: NOTES, kind: 'combined', status: 'declined', reason: null },
      ],
    });
    let asked = 0;
    t.deps.ai.relate = async (input) => {
      asked += 1;
      expect(input.candidates.map((entry) => entry.id)).toEqual([VIDEO, CHAT]);
      return { raw: { combine: [], combine_reason: null, link: null, link_reason: null }, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } };
    };
    expect(await relate(job, t.deps)).toEqual({ proposed: 0 });
    expect(asked).toBe(1);
    expect(t.relations().filter((row) => row.status === 'proposed')).toEqual([]);
  });

  it('leaves out sources a guide already stands for, guides themselves, and saves that are not ready', async () => {
    const t = setup({
      items: [
        item(GUIDE, 'PM interview guide', { hidden_in_areas: true }),
        item(NOTES, 'PM interview class notes', { status: 'understanding' }),
        item(PAGE, 'PM interview handwritten page'),
        item(id(6), 'Your PM interview guide, in one place', { type: 'document', article: { pages: [{ label: 'Note', path: null, item_id: GUIDE }] } }),
      ],
    }, [GUIDE, NOTES, id(6)]);
    let asked = 0;
    t.deps.ai.relate = async () => {
      asked += 1;
      return { raw: null, usage: { model: 'stand-in', input_tokens: 0, output_tokens: 0 } };
    };
    expect(await relate(job, t.deps)).toEqual({ proposed: 0 });
    // Nothing was left to ask about, so the model was not called.
    expect(asked).toBe(0);
  });

  it('does nothing for a guide, a hidden source or somebody else’s save', async () => {
    const guide = setup({ items: [item(PAGE, 'Your PM interview guide, in one place', { article: { pages: [{ label: 'Note', path: null }] } }), item(GUIDE, 'PM interview guide')] });
    expect(await relate(job, guide.deps)).toEqual({ proposed: 0 });
    const hidden = setup({ items: [item(PAGE, 'PM interview handwritten page', { hidden_in_areas: true }), item(GUIDE, 'PM interview guide')] });
    expect(await relate(job, hidden.deps)).toEqual({ proposed: 0 });
    const theirs = setup();
    expect(await relate({ ...job, user_id: OTHER }, theirs.deps)).toEqual({ proposed: 0 });
    expect(theirs.store.log.some((op) => op.op === 'rpc')).toBe(false);
  });

  it('only ever reads and writes the owner’s rows', async () => {
    const t = setup();
    await relate(job, t.deps);
    const unscoped = t.store.log.filter((op) => ['items', 'item_relations'].includes(op.table) && op.filter && op.filter.user_id !== USER);
    expect(unscoped).toEqual([]);
  });
});

describe('the pipeline', () => {
  it('relates a save once it is ready, and a failure there never fails the save', async () => {
    const seed = {
      areas: [{ id: 'a0000005-0000-4000-8000-000000000000', user_id: USER, name: 'Career', emoji: '💼', created_by: 'user', sort: 0, deleted_at: null }],
      item_areas: [{ item_id: PAGE, area_id: 'a0000005-0000-4000-8000-000000000000', user_id: USER, assigned_by: 'user' }],
      items: [
        item(GUIDE, 'PM interview guide'),
        item(NOTES, 'PM interview class notes, week 9'),
        item(PAGE, '', { status: 'queued', title: null, raw_text: 'PM interview handwritten page: the metric tree.', article: null, context_note: null, title_edited: false, original_path: null, source_url: null, triage: null, captured_at: '2026-12-03T15:00:00.000Z' }),
      ],
      job_log: [{ id: JOB, user_id: USER, item_id: PAGE, stage: 'ingest', status: 'queued' }],
    };
    const t = setup(seed, [GUIDE, NOTES]);
    expect(await runPipeline(job, async () => t.deps)).toEqual({ item_id: PAGE, status: 'ready' });
    expect(t.relations().map((row) => row.child_item_id)).toEqual([GUIDE, NOTES]);

    const broken = setup(seed, [GUIDE, NOTES], {
      relate: async () => {
        throw new Error('model unavailable');
      },
    });
    expect(await runPipeline(job, async () => broken.deps, { step: (_name, run) => run(), wait: async () => {}, isStageFailure: () => true })).toEqual({ item_id: PAGE, status: 'ready' });
    expect(broken.store.table('items').find((row) => row.id === PAGE)?.status).toBe('ready');
    expect(broken.relations()).toEqual([]);
  });
});
