// The `goal` job (PRD 11): a goal was just added. A new save is tagged to the goals it helps
// while it is read, but what was saved before the goal existed is not, so a new goal would open
// on an empty view. This finds the saves nearest to the goal's words, asks a small model which
// of them (and which open reminders) the goal is really about, and tags those.
//
// It only ever adds: a save keeps the goals it has, and a reminder that has a goal keeps it.
import { normalizeGoalMatch } from '@scribe/shared/memory';

import type { Runner } from './run';
import type { PipelineDeps } from './types';

export type GoalJob = { job_id: string; goal_id: string; user_id: string };
export type GoalTagResult = { goal_id: string; status: 'done'; saves: number; reminders: number } | { goal_id: string; status: 'skipped' | 'failed' };

const inline: Pick<Runner, 'step'> = { step: (_name, run) => run() };
const MAX_SAVES = 30;
const MAX_REMINDERS = 60;

async function tag(job: GoalJob, deps: PipelineDeps): Promise<GoalTagResult> {
  const owner = { user_id: job.user_id };
  const skipped: GoalTagResult = { goal_id: job.goal_id, status: 'skipped' };
  const [goal] = await deps.db.select<{ id: string; text: string; active: boolean }>('goals', { id: job.goal_id, ...owner }, { columns: 'id,text,active', limit: 1 });
  if (!goal) return skipped;
  const close = () => deps.db.update('job_log', { id: job.job_id }, { status: 'done', finished_at: deps.now() });
  if (!goal.active) {
    // Removed before the job ran: nothing to tag.
    await close();
    return skipped;
  }
  await deps.db.update('job_log', { id: job.job_id }, { status: 'running' });

  const embedded = await deps.ai.embed([goal.text]);
  const near = await deps.db.rpc<{ item_id: string }[] | null>('goal_matches', { p_user_id: job.user_id, p_embedding: JSON.stringify(embedded.vectors[0]), p_match_count: MAX_SAVES });
  const order = (near ?? []).map((row) => row.item_id);
  const [found, reminders] = await Promise.all([
    order.length > 0 ? deps.db.select<{ id: string; title: string | null; dek: string | null }>('items', { id: order, ...owner, deleted_at: null }, { columns: 'id,title,dek' }) : [],
    deps.db.select<{ id: string; title: string }>('reminders', { ...owner, goal_id: null, deleted_at: null, status: ['open', 'suggested'] }, { columns: 'id,title', limit: MAX_REMINDERS }),
  ]);
  const saves = order.flatMap((id) => found.filter((row) => row.id === id));
  if (saves.length + reminders.length === 0) {
    await close();
    return { goal_id: job.goal_id, status: 'done', saves: 0, reminders: 0 };
  }

  const answer = await deps.ai.matchGoal({ goal: goal.text, saves, reminders });
  const match = normalizeGoalMatch(answer.raw, saves, reminders);
  await deps.db.insert('item_goals', match.item_ids.map((item_id) => ({ item_id, goal_id: job.goal_id, ...owner })), { onConflict: 'item_id,goal_id' });
  // Still without a goal: one the person or another job set in the meantime stays.
  if (match.reminder_ids.length > 0) await deps.db.update('reminders', { id: match.reminder_ids, ...owner, goal_id: null }, { goal_id: job.goal_id });
  await deps.db.update('job_log', { id: job.job_id }, { status: 'done', model: answer.usage.model, input_tokens: answer.usage.input_tokens, output_tokens: answer.usage.output_tokens, finished_at: deps.now() });
  return { goal_id: job.goal_id, status: 'done', saves: match.item_ids.length, reminders: match.reminder_ids.length };
}

export async function runGoalTag(job: GoalJob, getDeps: () => Promise<PipelineDeps>, runner: Pick<Runner, 'step' | 'isStageFailure'> = inline): Promise<GoalTagResult> {
  try {
    // One step: every write in it only adds, so a second run leaves the same tags.
    return await runner.step('goal-tag', async () => tag(job, await getDeps()));
  } catch (error) {
    if (runner.isStageFailure && !runner.isStageFailure(error)) throw error;
    const detail = error instanceof Error ? error.message : 'unknown error';
    await runner.step('goal-tag-failed', async () => {
      const deps = await getDeps();
      await deps.db.update('job_log', { id: job.job_id }, { status: 'failed', error: detail.slice(0, 500), finished_at: deps.now() });
    });
    return { goal_id: job.goal_id, status: 'failed' };
  }
}
