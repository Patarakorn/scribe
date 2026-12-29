// The `goal` job (PRD 11): a new goal is matched against what the person already saved and the
// reminders they already have, so its view is not empty until the next capture.
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runGoalTag } from '../src/pipeline/goal-tag';
import type { PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '11111111-2222-4333-8444-555555555555';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const GOAL = '9a000001-0000-4000-8000-000000000000';
const NOW = '2026-12-29T16:00:00.000Z';
const job = { job_id: JOB, goal_id: GOAL, user_id: USER };

const item = (id: string, title: string, over: Row = {}): Row => ({ id, user_id: USER, type: 'document', status: 'ready', title, dek: null, hidden_in_areas: false, deleted_at: null, ...over });
const reminder = (id: string, title: string, over: Row = {}): Row => ({ id, user_id: USER, title, status: 'open', goal_id: null, deleted_at: null, ...over });

function setup(seed: Record<string, Row[]> = {}) {
  const calls: Row[] = [];
  const store = memory(
    {
      goals: [{ id: GOAL, user_id: USER, text: 'Land a product role by spring', emoji: '🎯', active: true }],
      items: [
        item('i-guide', 'PM Interview Guide'),
        item('i-tokyo', 'Six places to eat in Tokyo', { type: 'reel' }),
        item('i-resume', 'Résumé, final version', { dek: 'One page for product roles' }),
        item('i-hidden', 'PM interview class notes', { hidden_in_areas: true }),
        item('i-theirs', 'PM interview prep', { user_id: OTHER }),
      ],
      reminders: [reminder('r-reply', 'Reply to the recruiter'), reminder('r-food', 'Buy groceries'), reminder('r-tagged', 'Book a mock interview', { goal_id: 'another-goal' }), reminder('r-gone', 'Email the recruiter', { deleted_at: NOW })],
      item_goals: [],
      job_log: [{ id: JOB, user_id: USER, goal_id: GOAL, stage: 'goal', status: 'queued' }],
      ...seed,
    },
    {},
    {
      goal_matches: (args, table) => {
        calls.push(args);
        // The database answers with the caller's own ready saves, nearest first.
        return table('items')
          .filter((row) => row.user_id === args.p_user_id && row.status === 'ready' && !row.deleted_at && !row.hidden_in_areas)
          .map((row, index) => ({ item_id: row.id, similarity: 0.8 - index * 0.1 }));
      },
    },
  );
  const deps: PipelineDeps = { db: store.db, ai: createFakeAi(), links: createFakeResolver(), now: () => NOW };
  return { store, deps, calls };
}

describe('goal tagging', () => {
  it('tags the saves and reminders that help the goal', async () => {
    const t = setup();
    expect(await runGoalTag(job, async () => t.deps)).toEqual({ goal_id: GOAL, status: 'done', saves: 2, reminders: 1 });
    expect(t.store.table('item_goals')).toEqual([
      { item_id: 'i-guide', goal_id: GOAL, user_id: USER },
      { item_id: 'i-resume', goal_id: GOAL, user_id: USER },
    ]);
    expect(t.store.table('reminders').find((row) => row.id === 'r-reply')?.goal_id).toBe(GOAL);
    expect(t.store.table('reminders').find((row) => row.id === 'r-food')?.goal_id).toBeNull();
    expect(t.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'done', finished_at: NOW });
  });

  it('asks the database for the owner’s saves only, by the goal’s own words', async () => {
    const t = setup();
    await runGoalTag(job, async () => t.deps);
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0].p_user_id).toBe(USER);
    expect(typeof t.calls[0].p_embedding).toBe('string');
    expect(t.store.table('item_goals').some((row) => row.item_id === 'i-theirs')).toBe(false);
  });

  it('never moves a reminder that already has a goal', async () => {
    const t = setup();
    await runGoalTag(job, async () => t.deps);
    expect(t.store.table('reminders').find((row) => row.id === 'r-tagged')?.goal_id).toBe('another-goal');
    expect(t.store.table('reminders').find((row) => row.id === 'r-gone')?.goal_id).toBeNull();
  });

  it('can run twice and leave the same tags', async () => {
    const t = setup();
    await runGoalTag(job, async () => t.deps);
    await runGoalTag(job, async () => t.deps);
    expect(t.store.table('item_goals')).toHaveLength(2);
  });

  it('skips a goal that was removed, and one that is not the caller’s', async () => {
    const removed = setup({ goals: [{ id: GOAL, user_id: USER, text: 'Land a product role by spring', emoji: '🎯', active: false }] });
    expect(await runGoalTag(job, async () => removed.deps)).toEqual({ goal_id: GOAL, status: 'skipped' });
    expect(removed.store.table('item_goals')).toEqual([]);
    expect(removed.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'done' });

    const theirs = setup();
    expect(await runGoalTag({ ...job, user_id: OTHER }, async () => theirs.deps)).toEqual({ goal_id: GOAL, status: 'skipped' });
    expect(theirs.calls).toEqual([]);
  });

  it('marks the job failed when the model cannot be reached, and tags nothing', async () => {
    const t = setup();
    t.deps.ai.matchGoal = async () => {
      throw new Error('model unavailable');
    };
    expect(await runGoalTag(job, async () => t.deps)).toEqual({ goal_id: GOAL, status: 'failed' });
    expect(t.store.table('item_goals')).toEqual([]);
    expect(t.store.table('job_log').find((row) => row.id === JOB)).toMatchObject({ status: 'failed' });
  });
});
