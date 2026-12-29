// M8: a workout or a recipe saved from a link becomes a follow-along (PRD 7.3), and a place
// keeps what the phone found out about it when its save is written again (PRD 7.9, section 12).
import { FAKE_PUSH_DAY, FAKE_SALMON } from '@scribe/shared/fake-links';
import { FollowAlongData } from '@scribe/shared/understand';
import { describe, expect, it } from 'vitest';

import { createFakeResolver } from '../src/links/media-resolver';
import { createFakeAi } from '../src/pipeline/ai-fake';
import { runRewrite } from '../src/pipeline/rewrite';
import { runPipeline } from '../src/pipeline/run';
import type { PipelineDeps, Row } from '../src/pipeline/types';
import { memory } from './helpers/memory';

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const ITEM = '3fa85f64-5717-4562-b3fc-2c963f66afa6';
const JOB = '0b8f6a52-6f0e-4c53-9d0c-6f1d5c1d2e3f';
const NOW = '2026-12-29T15:00:30.000Z';
const job = { job_id: JOB, item_id: ITEM, user_id: USER };

const area = (n: number, name: string, emoji: string) => ({ id: `a000000${n}-0000-4000-8000-000000000000`, user_id: USER, name, emoji, created_by: 'user', sort: n - 1, deleted_at: null });
const AREAS = [area(1, 'Sports', '🏀'), area(2, 'Fun', '🎈'), area(3, 'Travel', '✈️')];

const reel = (url: string, over: Row = {}): Row => ({
  id: ITEM,
  user_id: USER,
  type: 'reel',
  status: 'queued',
  error: null,
  raw_text: null,
  context_note: null,
  title: null,
  title_edited: false,
  view: null,
  view_data: null,
  thumb_path: null,
  original_path: null,
  original_mime: null,
  original_name: null,
  original_width: null,
  original_height: null,
  source_url: url,
  source_platform: 'instagram',
  triage: null,
  captured_at: '2026-12-29T15:00:00.000Z',
  created_at: '2026-12-29T15:00:00.000Z',
  deleted_at: null,
  ...over,
});

function setup(url: string, seed: Record<string, Row[]> = {}) {
  const store = memory({
    profiles: [{ id: USER, timezone: 'America/New_York', settings: { suggestions_on: true } }],
    areas: AREAS,
    items: [reel(url)],
    item_areas: [{ item_id: ITEM, area_id: AREAS[0].id, user_id: USER, assigned_by: 'ai' }],
    job_log: [{ id: JOB, user_id: USER, item_id: ITEM, stage: 'ingest', status: 'queued' }],
    ...seed,
  });
  const deps: PipelineDeps = { db: store.db, ai: createFakeAi(), links: createFakeResolver(), now: () => NOW };
  const runner = { step: <T>(_name: string, fn: () => Promise<T>) => fn(), wait: async () => undefined };
  const run = () => runPipeline(job, async () => deps, runner);
  const rewrite = async (note: string) => {
    store.table('items')[0].context_note = note;
    store.table('job_log').push({ id: 'rewrite-1', user_id: USER, item_id: ITEM, stage: 'rewrite', status: 'queued' });
    return runRewrite({ ...job, job_id: 'rewrite-1' }, async () => deps);
  };
  const saved = () => store.table('items').find((row) => row.id === ITEM)!;
  return { ...store, deps, run, rewrite, saved };
}

describe('a workout reel', () => {
  it('opens as a follow-along: five movements in two blocks, with sets, reps, rest and where each is shown', async () => {
    const t = setup('https://www.instagram.com/reel/C7pushday/');
    expect(await t.run()).toEqual({ item_id: ITEM, status: 'ready' });
    const saved = t.saved();
    expect(saved).toMatchObject({ status: 'ready', view: 'follow_along', title: FAKE_PUSH_DAY.title, source_author: 'pushday.notes' });
    const data = FollowAlongData.parse(saved.view_data);
    expect(data.kind).toBe('workout');
    expect(data.total_minutes).toBe(25);
    expect(data.sections.flatMap((section) => section.steps).map((step) => [step.name, step.sets, step.reps, step.rest_seconds, step.t_seconds])).toEqual([
      ['Incline dumbbell press', 4, '8', 60, 5],
      ['Seated overhead press', 3, '10', 60, 12],
      ['Lateral raise', 3, '15', 60, 19],
      ['Push-up', 3, 'max', 60, 26],
      ['Overhead triceps extension', 3, '12', 60, 33],
    ]);
    // The routine is still an article, one tap away, and its moments are still the video's chips.
    const article = saved.article as { blocks: { type: string }[]; marks: { time: number }[] };
    expect(article.blocks.filter((block) => block.type === 'ex')).toHaveLength(5);
    expect(article.marks.map((mark) => mark.time)).toEqual([5, 12, 19, 26, 33]);
  });
});

describe('a recipe reel', () => {
  it('opens on its ingredients, then six steps, the timed ones with their seconds', async () => {
    const t = setup('https://www.instagram.com/reel/C9salmon/');
    await t.run();
    const saved = t.saved();
    expect(saved).toMatchObject({ view: 'follow_along', title: FAKE_SALMON.title });
    const data = FollowAlongData.parse(saved.view_data);
    expect(data).toMatchObject({ kind: 'recipe', serves: 'Serves 2', total_minutes: 25 });
    expect(data.ingredients.map((entry) => entry.text)).toEqual(FAKE_SALMON.ingredients);
    expect(data.sections.flatMap((section) => section.steps).map((step) => step.duration_seconds)).toEqual([null, null, 240, 120, 180, null]);
  });

  it('keeps the ingredients the person ticked when the article is written again', async () => {
    const t = setup('https://www.instagram.com/reel/C9salmon/');
    await t.run();
    const data = FollowAlongData.parse(t.saved().view_data);
    data.ingredients[0].done = true;
    data.ingredients[2].done = true;
    t.table('items')[0].view_data = data;
    expect(await t.rewrite('For Friday dinner.')).toEqual({ item_id: ITEM, status: 'ready' });
    const after = FollowAlongData.parse(t.saved().view_data);
    expect(after.ingredients.map((entry) => entry.done)).toEqual([true, false, true, false, false, false, false, false]);
  });
});

describe('the places of a save', () => {
  it('are stored with the city the source names', async () => {
    const t = setup('https://www.instagram.com/reel/C8onigiri/');
    await t.run();
    expect(t.saved().view).toBe('map');
    const places = t.table('places');
    expect(places).toHaveLength(6);
    expect(places.every((place) => place.city === 'Tokyo' && place.user_id === USER && place.item_id === ITEM)).toBe(true);
  });

  it('keep the coordinates the phone found when the article is written again', async () => {
    const t = setup('https://www.instagram.com/reel/C8onigiri/');
    await t.run();
    // The phone located two of them (PRD section 12), one only roughly.
    Object.assign(t.table('places').find((place) => place.name === 'Sushi Nami')!, { lat: 35.6751, lng: 139.7634, geocode_status: 'found' });
    Object.assign(t.table('places').find((place) => place.name === 'Kissa Lune')!, { lat: 35.696, lng: 139.758, geocode_status: 'approximate' });
    Object.assign(t.table('places').find((place) => place.name === 'Curry Hatch')!, { geocode_status: 'not_found' });

    await t.rewrite('For the March trip.');
    const places = t.table('places');
    expect(places).toHaveLength(6);
    expect(places.find((place) => place.name === 'Sushi Nami')).toMatchObject({ lat: 35.6751, lng: 139.7634, geocode_status: 'found', city: 'Tokyo' });
    expect(places.find((place) => place.name === 'Kissa Lune')).toMatchObject({ lat: 35.696, lng: 139.758, geocode_status: 'approximate' });
    expect(places.find((place) => place.name === 'Curry Hatch')).toMatchObject({ geocode_status: 'not_found' });
    // A place nobody has looked for yet is still waiting to be.
    expect(places.find((place) => place.name === 'Onigiri Tomo')!.lat ?? null).toBeNull();
  });
});
