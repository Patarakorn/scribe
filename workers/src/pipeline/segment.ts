// The `segment` job (PRD 7.3, 8.3): one minute of a recording that is still being made is
// transcribed as soon as its audio is in Storage, so the recorder can show the words about a
// minute behind. After the first minutes it also files the recording, when it is sure where.
//
// It is a plain function, not a durable one: one model call, tried again by Lambda itself when
// the model hiccups. Claiming the segment in one statement keeps a second delivery from doing
// the work twice.
import { localDate } from '@scribe/shared/dates';
import { languageOf } from '@scribe/shared/language';
import type { PromptGoal } from '@scribe/shared/prompts';
import { type AreaRef, confidentAreaIds, normalizeTriage } from '@scribe/shared/triage';

import { hear, promptFrom, SEGMENT_COLUMNS, type SegmentRow } from './recording';
import { type Job, logStage } from './stages';
import { type PipelineDeps, PermanentError } from './types';

export type SegmentJobIds = Job & { ord: number };
export type SegmentResult = { status: 'done' | 'skipped' | 'failed' };

const MAX_ATTEMPTS = 3;
/** The recording is filed from its first minutes. After that the read at Stop decides. */
const FILE_WITHIN_SEGMENTS = 5;
const TRIAGE_CHARS = 6000;

export async function transcribeSegment(job: SegmentJobIds, deps: PipelineDeps): Promise<SegmentResult> {
  const mine = { item_id: job.item_id, user_id: job.user_id };
  const [segment] = await deps.db.select<SegmentRow>('recording_segments', { ...mine, ord: job.ord }, { columns: SEGMENT_COLUMNS, limit: 1 });
  // Not there for this owner: a removed recording, or a job that names someone else's.
  if (!segment) return { status: 'skipped' };
  const attempts = (Number(segment.attempts) || 0) + 1;
  const own = { id: segment.id, user_id: job.user_id };
  if ((await deps.db.update('recording_segments', { ...own, status: 'queued' }, { status: 'transcribing', attempts })) !== 1) return { status: 'skipped' };

  const started = Date.parse(deps.now());
  const logged = (status: 'done' | 'failed', more: Record<string, unknown>) =>
    deps.db.update('job_log', { id: job.job_id, user_id: job.user_id }, { status, duration_ms: Math.max(0, Date.parse(deps.now()) - started), finished_at: deps.now(), ...more });
  try {
    const [previous] = job.ord > 0 ? await deps.db.select<SegmentRow>('recording_segments', { ...mine, ord: job.ord - 1 }, { columns: 'text', limit: 1 }) : [];
    const heard = await hear(segment, deps, promptFrom(previous));
    await deps.db.update('recording_segments', own, { status: 'done', text: heard.text, error: null });
    await logged('done', { model: heard.usage.model, input_tokens: heard.usage.input_tokens, output_tokens: heard.usage.output_tokens });
  } catch (error) {
    const detail = (error instanceof Error ? error.message : 'unknown error').slice(0, 500);
    if (error instanceof PermanentError || attempts >= MAX_ATTEMPTS) {
      // The read at Stop tries it once more, and marks the gap in the transcript if that fails too.
      await deps.db.update('recording_segments', own, { status: 'failed', error: detail });
      await logged('failed', { error: detail });
      return { status: 'failed' };
    }
    // Back in line, and thrown so the function is run again.
    await deps.db.update('recording_segments', own, { status: 'queued' });
    throw error;
  }

  try {
    await fileEarly(job, deps);
  } catch (error) {
    // Filing early is a bonus. Ids and the error's name only: never what was said.
    console.error('could not file the recording early', { item_id: job.item_id, name: (error as Error).name });
  }
  return { status: 'done' };
}

/** Files a recording that is still running and has no Area yet, when its title and first words make it clear. */
async function fileEarly(job: SegmentJobIds, deps: PipelineDeps): Promise<void> {
  if (job.ord >= FILE_WITHIN_SEGMENTS) return;
  const mine = { item_id: job.item_id, user_id: job.user_id };
  const [[item], links] = await Promise.all([
    deps.db.select<{ status: string; title: string | null }>('items', { id: job.item_id, user_id: job.user_id, deleted_at: null }, { columns: 'status,title', limit: 1 }),
    deps.db.select('item_areas', mine, { columns: 'area_id', limit: 1 }),
  ]);
  if (!item || item.status !== 'recording' || links.length > 0) return;
  const started = Date.parse(deps.now());
  const [areas, goals, profiles, segments] = await Promise.all([
    deps.db.select<AreaRef>('areas', { user_id: job.user_id, deleted_at: null }, { columns: 'id,name,emoji', order: 'sort' }),
    deps.db.select<PromptGoal>('goals', { user_id: job.user_id, active: true }, { columns: 'text,emoji' }),
    deps.db.select<{ timezone: string | null; settings: { language?: unknown } | null }>('profiles', { id: job.user_id }, { columns: 'timezone,settings', limit: 1 }),
    deps.db.select<SegmentRow>('recording_segments', { ...mine, status: 'done' }, { columns: 'ord,text' }),
  ]);
  if (areas.length === 0) return;
  const said = segments.sort((a, b) => Number(a.ord) - Number(b.ord)).map((segment) => segment.text ?? '').join(' ').trim().slice(0, TRIAGE_CHARS);
  if (!said) return;
  const answer = await deps.ai.triage({ type: 'recording', text: `${item.title ?? ''}\n${said}`.trim(), areas, goals, today: localDate(new Date(deps.now()), profiles[0]?.timezone ?? 'UTC'), language: languageOf(profiles[0]?.settings) });
  const result = normalizeTriage(answer.raw, areas);
  const sure = result ? confidentAreaIds(result) : [];
  if (sure.length > 0) await deps.db.insert('item_areas', sure.map((area_id) => ({ ...mine, area_id, assigned_by: 'ai' })), { onConflict: 'item_id,area_id' });
  await logStage(job, deps, 'triage', started, answer.usage);
}
