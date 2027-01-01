// M18, "fewer, sharper" suggestions in the full read: the suggestion always has a day and a time,
// carries the repeat the save asked for, the model is shown the reminders the person has, and a
// suggestion that repeats one of them is dropped. The same when a suggestion is made again in place.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { understand } from '../src/pipeline/stages';
import type { PipelineDeps, Row, UnderstandCall } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
// 16:00 UTC on Tuesday 29 Dec 2026: 11:00 in New York, where the person lives.
const NOW = '2026-12-29T16:00:00.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };
const GYM = 'Create a reminder to go to the gym every day except for Sunday, where it’s my rest day. Make it recurring.';
const SIX_DAYS = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA';

const item = (over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'note',
  status: 'understanding',
  raw_text: GYM,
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
let made = 0;
const reminder = (title: string, over: Row = {}): Row => ({
  id: `r-${++made}`,
  user_id: USER,
  title,
  due_date: null,
  due_time: null,
  repeat_rule: null,
  status: 'open',
  created_via: 'manual',
  source_item_id: null,
  deleted_at: null,
  created_at: `2026-12-${String(10 + (made % 18)).padStart(2, '0')}T10:00:00.000Z`,
  ...over,
});

function setup(seed: Record<string, Row[]> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: [{ id: 'a0000002-0000-4000-8000-000000000000', user_id: USER, name: 'Sports', emoji: '🏀', created_by: 'user', deleted_at: null }],
    goals: [],
    memory_facts: [],
    items: [item()],
    item_relations: [],
    item_goals: [],
    item_areas: [],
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
  const mine = () => store.table('reminders').filter((row) => row.source_item_id === ITEM);
  return { store, deps, calls, mine };
}

describe('understand: the suggestion is a whole reminder (M18)', () => {
  it('writes the repeat the save asked for, with a day and a time', async () => {
    const t = setup();
    await understand(job, t.deps);
    // Nothing said about when: two hours on, today, a Tuesday, which is one of its days.
    expect(t.mine()).toHaveLength(1);
    expect(t.mine()[0]).toMatchObject({ title: 'Go to the gym', due_date: '2026-12-29', due_time: '13:00', repeat_rule: SIX_DAYS, status: 'suggested', created_via: 'suggestion' });
  });

  it('fills a day and a time for a suggestion with neither, and no repeat when none was asked for', async () => {
    const t = setup({ items: [item({ raw_text: 'Hot pot Saturday: buy napa cabbage.' })] });
    await understand(job, t.deps);
    expect(t.mine()[0]).toMatchObject({ title: 'Hot pot Saturday', due_date: '2027-01-02', due_time: '09:00', repeat_rule: null });
  });

  it('a suggestion read again is changed in place with its repeat', async () => {
    const t = setup({ reminders: [reminder('Gym', { id: 'r-own', status: 'suggested', created_via: 'suggestion', source_item_id: ITEM })] });
    await understand(job, t.deps, { again: true });
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'r-own', title: 'Go to the gym', due_date: '2026-12-29', due_time: '13:00', repeat_rule: SIX_DAYS, status: 'suggested' })]);
  });

  it('suggests nothing for engagement bait', async () => {
    const t = setup({ items: [item({ raw_text: 'Hot pot Saturday recipe. Comment BROTH and I’ll send you the list.' })] });
    await understand(job, t.deps);
    expect(t.mine()).toEqual([]);
  });
});

describe('understand: never a reminder the person already has (M18)', () => {
  it('shows the model their open and suggested reminders, newest first, and no one else’s', async () => {
    const t = setup({
      reminders: [
        reminder('Call mom', { created_at: '2026-12-20T10:00:00.000Z' }),
        reminder('Book a table at Lune', { status: 'suggested', created_via: 'suggestion', source_item_id: 'another-save', created_at: '2026-12-28T10:00:00.000Z' }),
        reminder('Renew the passport', { status: 'done' }),
        reminder('Water the plants', { status: 'dismissed' }),
        reminder('Pay the old bill', { deleted_at: '2026-12-21T10:00:00.000Z' }),
        reminder('Their own reminder', { user_id: OTHER }),
        reminder('This save’s own', { status: 'suggested', created_via: 'suggestion', source_item_id: ITEM }),
      ],
    });
    await understand(job, t.deps);
    expect(t.calls[0].reminders).toEqual(['Book a table at Lune', 'Call mom']);
  });

  it('at most thirty, the newest', async () => {
    const many = Array.from({ length: 45 }, (_, index) => reminder(`Errand ${index}`, { created_at: new Date(Date.UTC(2026, 10, 1 + index)).toISOString() }));
    const t = setup({ reminders: many });
    await understand(job, t.deps);
    expect(t.calls[0].reminders).toHaveLength(30);
    expect(t.calls[0].reminders?.[0]).toBe('Errand 44');
    expect(t.calls[0].reminders).not.toContain('Errand 14');
  });

  it('drops a suggestion that repeats one, and does not write a second', async () => {
    const t = setup({ reminders: [reminder('Gym every day except Sunday')] });
    await understand(job, t.deps);
    expect(t.mine()).toEqual([]);
    expect(t.store.table('reminders')).toHaveLength(1);
  });

  it('read again, a suggestion that now repeats another reminder goes', async () => {
    const t = setup({
      reminders: [reminder('Go to the gym', { status: 'open' }), reminder('Gym', { id: 'r-own', status: 'suggested', created_via: 'suggestion', source_item_id: ITEM })],
    });
    await understand(job, t.deps, { again: true });
    expect(t.mine()).toEqual([]);
    expect(t.store.table('reminders').map((row) => row.title)).toEqual(['Go to the gym']);
  });

  it('its own suggestion is not a reminder it repeats', async () => {
    const t = setup({ reminders: [reminder('Go to the gym', { id: 'r-own', status: 'suggested', created_via: 'suggestion', source_item_id: ITEM })] });
    await understand(job, t.deps, { again: true });
    expect(t.mine()).toEqual([expect.objectContaining({ id: 'r-own', repeat_rule: SIX_DAYS })]);
  });
});
