// What M7 adds to the full read of a save (PRD 10.3, 11): facts reach the model, a save is tagged
// to the goals it helps and its reminder carries the goal, and a linked chat adds its section.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runRewrite } from '../src/pipeline/rewrite';
import { understand } from '../src/pipeline/stages';
import type { PipelineDeps, Row, UnderstandCall } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const CHAT = '3fa85f64-5717-4562-b3fc-2c963f66afa7';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const GOAL = '9a000001-0000-4000-8000-000000000000';
const NOW = '2026-12-29T16:00:00.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };

const item = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'note',
  status: 'understanding',
  raw_text: 'Mock interview on Saturday with the recruiter. Buy a notebook first.',
  context_note: null,
  title: null,
  title_edited: false,
  dek: null,
  article: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  source_url: null,
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

function setup(seed: Record<string, Row[]> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [{ id: 'a0000005-0000-4000-8000-000000000000', user_id: USER, name: 'Career', emoji: '💼', created_by: 'user', deleted_at: null }],
    goals: [
      { id: GOAL, user_id: USER, text: 'Land a product role by spring', emoji: '🎯', active: true },
      { id: 'goal-off', user_id: USER, text: 'Interview well', emoji: '🎯', active: false },
      { id: 'goal-theirs', user_id: OTHER, text: 'Land a product role', emoji: '🎯', active: true },
    ],
    memory_facts: [
      { id: 'f1', user_id: USER, text: 'Interviewing for product roles', active: true },
      { id: 'f2', user_id: USER, text: 'Removed fact', active: false },
      { id: 'f3', user_id: OTHER, text: 'Somebody else’s fact', active: true },
    ],
    items: [item()],
    item_relations: [],
    item_goals: [],
    actionables: [],
    places: [],
    reminders: [],
    item_chunks: [],
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'running' }],
    ...seed,
  });
  const fake = createFakeAi();
  const calls: UnderstandCall[] = [];
  const deps: PipelineDeps = {
    db: store.db,
    ai: {
      ...fake,
      understand: async (input) => {
        calls.push(input);
        return fake.understand(input);
      },
    },
    links: createFakeResolver(),
    now: () => NOW,
  };
  return { store, deps, calls, saved: () => store.table('items').find((row) => row.id === ITEM)! };
}

describe('understand: facts and goals', () => {
  it('gives the model the facts and goals that are the person’s own and still on', async () => {
    const t = setup();
    await understand(job, t.deps);
    expect(t.calls[0].facts).toEqual(['Interviewing for product roles']);
    expect(t.calls[0].goals.map((goal) => goal.text)).toEqual(['Land a product role by spring']);
  });

  it('tags the save to the goal it helps and gives its suggested reminder that goal', async () => {
    const t = setup();
    await understand(job, t.deps);
    expect(t.store.table('item_goals')).toEqual([{ item_id: ITEM, goal_id: GOAL, user_id: USER }]);
    expect(t.store.table('reminders')).toHaveLength(1);
    expect(t.store.table('reminders')[0]).toMatchObject({ user_id: USER, source_item_id: ITEM, status: 'suggested', goal_id: GOAL });
  });

  it('gives the goal to a reminder triage already suggested, and leaves one that has a goal', async () => {
    const t = setup({ reminders: [{ id: 'r1', user_id: USER, source_item_id: ITEM, title: 'Mock interview', status: 'suggested', goal_id: null }] });
    await understand(job, t.deps);
    expect(t.store.table('reminders')).toHaveLength(1);
    expect(t.store.table('reminders')[0].goal_id).toBe(GOAL);

    const kept = setup({ reminders: [{ id: 'r1', user_id: USER, source_item_id: ITEM, title: 'Mock interview', status: 'open', goal_id: 'chosen-by-hand' }] });
    await understand(job, kept.deps);
    expect(kept.store.table('reminders')[0].goal_id).toBe('chosen-by-hand');
  });

  it('suggests a reminder with no goal when the save helps none', async () => {
    const t = setup({ items: [item({ raw_text: 'Hot pot Saturday: buy napa cabbage.' })] });
    await understand(job, t.deps);
    expect(t.store.table('item_goals')).toEqual([]);
    expect(t.store.table('reminders')[0]).toMatchObject({ goal_id: null });
  });
});

describe('understand: a linked chat', () => {
  const chat = item({ id: CHAT, type: 'chat', status: 'ready', title: 'Permissions: prompt or harness?', raw_text: 'You: where do permissions live?\nAssistant: In the harness, not the prompt.', captured_at: '2026-12-16T15:00:00.000Z' });
  const linked = (status: string): Row => ({ id: 'rel-1', user_id: USER, parent_item_id: ITEM, child_item_id: CHAT, kind: 'linked', status, reason: 'You asked about this' });
  const headings = (row: Row) => ((row.article as { blocks: { type: string; text?: string }[] }).blocks ?? []).filter((block) => block.type === 'h').map((block) => block.text);

  it('adds “From your AI chat” once the link is accepted', async () => {
    const t = setup({ items: [item({ status: 'ready', rewriting: true }), chat], item_relations: [linked('accepted')], job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' }] });
    expect(await runRewrite(job, async () => t.deps)).toEqual({ item_id: ITEM, status: 'ready' });
    expect(t.calls[0].linkedChats).toEqual([{ title: 'Permissions: prompt or harness?', text: 'You: where do permissions live?\nAssistant: In the harness, not the prompt.', date: 'Dec 16' }]);
    expect(headings(t.saved())).toContain('From your AI chat');
    expect(t.saved().rewriting).toBe(false);
  });

  it('leaves it out while the link is only proposed, was undone, or the chat is gone', async () => {
    const proposed = setup({ items: [item(), chat], item_relations: [linked('proposed')] });
    await understand(job, proposed.deps);
    expect(proposed.calls[0].linkedChats ?? []).toEqual([]);
    expect(headings(proposed.saved())).not.toContain('From your AI chat');

    const gone = setup({ items: [item(), { ...chat, deleted_at: NOW }], item_relations: [linked('accepted')] });
    await understand(job, gone.deps);
    expect(gone.calls[0].linkedChats ?? []).toEqual([]);
  });
});

describe('understand: a combined guide', () => {
  it('keeps its pages and its source line when it is written again', async () => {
    const pages = [{ label: 'Note: Class notes', path: null, bucket: null, item_id: CHAT }];
    const t = setup({
      items: [
        item({
          type: 'document',
          status: 'ready',
          rewriting: true,
          context_note: 'For the Friday loop',
          title: 'Your PM interview guide, in one place',
          raw_text: 'Source 1 of 1. Note: Class notes\nPM interview class notes: metric trees.',
          source_line: 'From 2 sources, saved Nov 20 to Dec 3',
          article: { kicker: null, headline: 'Your PM interview guide, in one place', dek: null, source_line: 'From 2 sources, saved Nov 20 to Dec 3', hero: null, blocks: [], marks: [], pages },
        }),
      ],
      job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' }],
    });
    await runRewrite(job, async () => t.deps);
    const article = t.saved().article as { pages: unknown[]; source_line: string; blocks: { text?: string }[] };
    expect(article.pages).toEqual(pages);
    expect(article.source_line).toBe('From 2 sources, saved Nov 20 to Dec 3');
    expect(t.saved().source_line).toBe('From 2 sources, saved Nov 20 to Dec 3');
    expect(t.calls[0].combined).toBe(1);
    expect(article.blocks[0].text).toBe('With your note in mind: For the Friday loop');
  });
});
