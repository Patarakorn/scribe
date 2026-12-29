import { FAKE_PUSH_DAY, FAKE_SALMON } from '@scribe/shared/fake-links';
import { clockSeconds } from '@scribe/shared/links';
import type { FollowAlongData, FollowStep } from '@scribe/shared/understand';
import { describe, expect, it } from 'vitest';

import {
  againAdded,
  againOffer,
  againTitle,
  canPrevious,
  due,
  elapsed,
  finishStats,
  finishTitle,
  firstPage,
  flatSteps,
  follow,
  kicker,
  mmss,
  nextLabel,
  overviewChips,
  progress,
  repsLabel,
  restView,
  rowMeta,
  setLabel,
  setsOf,
  startFollow,
  startLabel,
  swipeStep,
  timerView,
  toggleIngredient,
  watchLabel,
  type FollowAction,
  type FollowState,
} from '@/lib/follow-logic';

// The two follow-alongs the stand-in writes: the design's push day and its salmon.
const PUSH: FollowAlongData = {
  kind: 'workout',
  total_minutes: FAKE_PUSH_DAY.minutes,
  serves: null,
  ingredients: [],
  sections: FAKE_PUSH_DAY.sections.map(([title, which]) => ({
    title,
    steps: which.map((index) => FAKE_PUSH_DAY.moves[index]).map(([at, name, sets, reps, cue]) => ({ name, detail: cue, sets, reps, rest_seconds: FAKE_PUSH_DAY.rest, duration_seconds: null, t_seconds: clockSeconds(at) })),
  })),
};
const SALMON: FollowAlongData = {
  kind: 'recipe',
  total_minutes: FAKE_SALMON.minutes,
  serves: FAKE_SALMON.serves,
  ingredients: FAKE_SALMON.ingredients.map((text) => ({ text, done: false })),
  sections: FAKE_SALMON.sections.map(([title, which]) => ({
    title,
    steps: which.map((index) => FAKE_SALMON.steps[index]).map(([at, name, detail, seconds]) => ({ name, detail, sets: null, reps: null, rest_seconds: null, duration_seconds: seconds || null, t_seconds: clockSeconds(at) })),
  })),
};

const step = (over: Partial<FollowStep> = {}): FollowStep => ({ name: 'Plank', detail: null, sets: null, reps: null, rest_seconds: null, duration_seconds: null, t_seconds: null, ...over });
const T0 = 1_800_000_000_000;
const run = (data: FollowAlongData, state: FollowState, ...actions: FollowAction[]) => actions.reduce((now, action) => follow(data, now, action), state);

describe('the steps of a follow-along', () => {
  it('are one list across the sections, each with its section', () => {
    const steps = flatSteps(PUSH);
    expect(steps.map((entry) => entry.index)).toEqual([0, 1, 2, 3, 4]);
    expect(steps[1]).toMatchObject({ name: 'Seated overhead press', section: 'Press', sets: 3, reps: '10' });
    expect(steps[2].section).toBe('Shoulders and triceps');
    expect(flatSteps(SALMON)).toHaveLength(6);
  });

  it('start at the ingredients for a recipe that has some, else at the first step', () => {
    expect(firstPage(SALMON)).toBe(-1);
    expect(firstPage(PUSH)).toBe(0);
    expect(firstPage({ ...SALMON, ingredients: [] })).toBe(0);
  });
});

describe('the overview', () => {
  it('says how long it takes, how much there is, and how many it serves', () => {
    expect(overviewChips(PUSH)).toEqual({ total: '25 min', count: '5 movements', serves: null });
    expect(overviewChips(SALMON)).toEqual({ total: '25 min', count: '6 steps', serves: 'Serves 2' });
    expect(overviewChips({ ...PUSH, total_minutes: null, sections: [{ title: 'One', steps: [step()] }] })).toEqual({ total: null, count: '1 movement', serves: null });
    expect(overviewChips({ ...SALMON, serves: '  ', sections: [{ title: 'One', steps: [step()] }] })).toEqual({ total: '25 min', count: '1 step', serves: null });
  });

  it('gives each row what it asks for', () => {
    const [press] = flatSteps(PUSH);
    expect(rowMeta(press)).toBe('4 × 8');
    expect(rowMeta(flatSteps(PUSH)[3])).toBe('3 × max');
    expect(rowMeta(flatSteps(SALMON)[4])).toBe('3 min');
    expect(rowMeta(flatSteps(SALMON)[0])).toBe('');
    expect(rowMeta(step({ duration_seconds: 45 }))).toBe('45 sec');
    expect(rowMeta(step({ duration_seconds: 90 }))).toBe('2 min');
    expect(rowMeta(step({ sets: 3, duration_seconds: 45 }))).toBe('3 × 45 sec');
    expect(rowMeta(step({ sets: 3 }))).toBe('3 sets');
    expect(rowMeta(step({ sets: 1 }))).toBe('1 set');
    expect(rowMeta(step({ reps: '10 each side' }))).toBe('10 each side');
  });

  it('names its button', () => {
    expect(startLabel(PUSH)).toBe('Start');
    expect(startLabel(SALMON)).toBe('Start cooking');
  });
});

describe('opening the player', () => {
  it('opens where it was asked to, with nothing done', () => {
    expect(startFollow(PUSH, 2, T0)).toEqual({ at: 2, sets: {}, rest: null, timers: {}, startedAt: T0, finishedAt: null });
  });

  it('keeps to the pages there are', () => {
    expect(startFollow(PUSH, -1, T0).at).toBe(0);
    expect(startFollow(SALMON, -1, T0).at).toBe(-1);
    expect(startFollow(PUSH, 99, T0).at).toBe(4);
    expect(startFollow(SALMON, Number.NaN, T0).at).toBe(-1);
  });
});

describe('moving between steps', () => {
  it('goes forward and back, and stops at both ends', () => {
    let state = startFollow(SALMON, -1, T0);
    state = follow(SALMON, state, { type: 'previous', now: T0 });
    expect(state.at).toBe(-1);
    state = follow(SALMON, state, { type: 'next', now: T0 });
    expect(state.at).toBe(0);
    state = follow(SALMON, state, { type: 'go', to: 99, now: T0 });
    expect(state.at).toBe(6);
    state = follow(SALMON, state, { type: 'next', now: T0 });
    expect(state.at).toBe(6);
    expect(follow(PUSH, startFollow(PUSH, 0, T0), { type: 'go', to: -1, now: T0 }).at).toBe(0);
  });

  it('returns the same state when nothing moves', () => {
    const state = startFollow(PUSH, 0, T0);
    expect(follow(PUSH, state, { type: 'previous', now: T0 })).toBe(state);
    expect(follow(PUSH, state, { type: 'go', to: 0, now: T0 })).toBe(state);
  });

  it('leaves a rest behind with its step', () => {
    const resting = follow(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 0, now: T0 });
    expect(resting.rest).not.toBeNull();
    const moved = follow(PUSH, resting, { type: 'next', now: T0 + 5_000 });
    expect(moved.rest).toBeNull();
    // The sets that were done stay done.
    expect(moved.sets).toEqual({ 0: 1 });
  });

  it('says where the wide button leads', () => {
    expect(nextLabel(SALMON, -1)).toBe('Start cooking');
    expect(nextLabel(SALMON, 0)).toBe('Next');
    expect(nextLabel(SALMON, 5)).toBe('Finish');
    expect(nextLabel(SALMON, 6)).toBe('Close');
    expect(nextLabel(PUSH, 4)).toBe('Finish');
  });

  it('offers Previous everywhere but the first page', () => {
    expect(canPrevious(SALMON, -1)).toBe(false);
    expect(canPrevious(SALMON, 0)).toBe(true);
    expect(canPrevious(PUSH, 0)).toBe(false);
    expect(canPrevious(PUSH, 5)).toBe(true);
  });

  it('reads a swipe: far enough, or a flick, and the way it went', () => {
    expect(swipeStep(-71, 0)).toBe(1);
    expect(swipeStep(71, 0)).toBe(-1);
    expect(swipeStep(-70, 0)).toBe(0);
    expect(swipeStep(40, 0)).toBe(0);
    expect(swipeStep(-30, -900)).toBe(1);
    expect(swipeStep(30, 900)).toBe(-1);
    // A jitter is not a flick, and a flick back the other way cancels.
    expect(swipeStep(-6, -900)).toBe(0);
    expect(swipeStep(-90, 900)).toBe(0);
  });
});

describe('the line over a page', () => {
  it('counts the step and names its section', () => {
    expect(kicker(PUSH, 0)).toBe('Step 1 of 5 · Press');
    expect(kicker(PUSH, 1)).toBe('Step 2 of 5 · Press');
    expect(kicker(PUSH, 4)).toBe('Step 5 of 5 · Shoulders and triceps');
  });

  it('says what the recipe makes over its ingredients, with the parts it has', () => {
    expect(kicker(SALMON, -1)).toBe('Serves 2 · 25 min');
    expect(kicker({ ...SALMON, serves: null }, -1)).toBe('25 min');
    expect(kicker({ ...SALMON, total_minutes: null }, -1)).toBe('Serves 2');
    expect(kicker({ ...SALMON, serves: null, total_minutes: null }, -1)).toBe('');
  });

  it('is empty on the last page', () => {
    expect(kicker(PUSH, 5)).toBe('');
  });
});

describe('the bar across the top', () => {
  it('has a segment a step: done, current, still ahead', () => {
    expect(progress(PUSH, 1)).toEqual(['done', 'current', 'ahead', 'ahead', 'ahead']);
    expect(progress(SALMON, -1)).toEqual(['ahead', 'ahead', 'ahead', 'ahead', 'ahead', 'ahead']);
    expect(progress(PUSH, 5)).toEqual(['done', 'done', 'done', 'done', 'done']);
  });
});

describe('sets', () => {
  it('counts a step with reps and no number of sets as one set', () => {
    expect(setsOf(step({ sets: 4 }))).toBe(4);
    expect(setsOf(step({ reps: '10' }))).toBe(1);
    expect(setsOf(step())).toBe(0);
  });

  it('ticks the next dot and starts the rest', () => {
    const state = follow(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 0, now: T0 + 1_000 });
    expect(state.sets).toEqual({ 0: 1 });
    expect(state.rest).toEqual({ step: 0, endsAt: T0 + 61_000 });
  });

  it('takes a done dot back, and the rest with it', () => {
    const state = run(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 0, now: T0 }, { type: 'set', dot: 1, now: T0 }, { type: 'set', dot: 1, now: T0 });
    expect(state.sets).toEqual({ 0: 1 });
    expect(state.rest).toBeNull();
    expect(run(PUSH, state, { type: 'set', dot: 0, now: T0 }).sets).toEqual({ 0: 0 });
  });

  it('does not rest after the last set', () => {
    const state = run(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 0, now: T0 }, { type: 'set', dot: 1, now: T0 }, { type: 'set', dot: 2, now: T0 }, { type: 'set', dot: 3, now: T0 });
    expect(state.sets).toEqual({ 0: 4 });
    expect(state.rest).toBeNull();
  });

  it('counts a dot further along as every set up to it', () => {
    expect(follow(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 2, now: T0 }).sets).toEqual({ 0: 3 });
    expect(follow(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 9, now: T0 }).sets).toEqual({ 0: 4 });
  });

  it('does not rest when the step names no rest', () => {
    const data: FollowAlongData = { ...PUSH, sections: [{ title: 'One', steps: [step({ sets: 3, reps: '5' })] }] };
    expect(follow(data, startFollow(data, 0, T0), { type: 'set', dot: 0, now: T0 }).rest).toBeNull();
  });

  it('changes nothing where there are no sets', () => {
    const state = startFollow(SALMON, 0, T0);
    expect(follow(SALMON, state, { type: 'set', dot: 0, now: T0 })).toBe(state);
    const ingredients = startFollow(SALMON, -1, T0);
    expect(follow(SALMON, ingredients, { type: 'set', dot: 0, now: T0 })).toBe(ingredients);
  });

  it('says which set is next', () => {
    expect(setLabel(4, 0)).toBe('Set 1 of 4');
    expect(setLabel(4, 1)).toBe('Set 2 of 4');
    expect(setLabel(4, 4)).toBe('All 4 sets done');
    expect(setLabel(1, 0)).toBe('Set 1 of 1');
    expect(setLabel(1, 1)).toBe('Set done');
  });

  it('writes the reps out', () => {
    expect(repsLabel('8')).toBe('8 reps');
    expect(repsLabel('1')).toBe('1 rep');
    expect(repsLabel('max')).toBe('To failure');
    expect(repsLabel('30 s')).toBe('30 seconds');
    expect(repsLabel('10 each side')).toBe('10 each side');
    expect(repsLabel(null)).toBe('');
  });
});

describe('the rest between sets', () => {
  const resting = follow(PUSH, startFollow(PUSH, 0, T0), { type: 'set', dot: 0, now: T0 });

  it('counts down from the clock, not from ticks', () => {
    expect(restView(PUSH, resting, T0)).toEqual({ left: 60, share: 1 });
    expect(restView(PUSH, resting, T0 + 18_000)).toEqual({ left: 42, share: 0.7 });
    // The phone was locked for most of it.
    expect(restView(PUSH, resting, T0 + 59_200)).toEqual({ left: 1, share: expect.closeTo(0.0133, 3) });
    expect(restView(PUSH, resting, T0 + 75_000)).toEqual({ left: 0, share: 0 });
    expect(restView(PUSH, startFollow(PUSH, 0, T0), T0)).toBeNull();
  });

  it('ends when its time has passed', () => {
    expect(due(resting, T0 + 59_000)).toEqual({ rest: false, timers: [] });
    expect(follow(PUSH, resting, { type: 'tick', now: T0 + 59_000 })).toBe(resting);
    expect(due(resting, T0 + 60_000)).toEqual({ rest: true, timers: [] });
    expect(follow(PUSH, resting, { type: 'tick', now: T0 + 60_000 }).rest).toBeNull();
  });

  it('can be skipped', () => {
    expect(follow(PUSH, resting, { type: 'skipRest' }).rest).toBeNull();
    const idle = startFollow(PUSH, 0, T0);
    expect(follow(PUSH, idle, { type: 'skipRest' })).toBe(idle);
  });
});

describe('a step on a timer', () => {
  const sear = flatSteps(SALMON)[2];
  const idle = startFollow(SALMON, 2, T0);

  it('waits to be started', () => {
    expect(timerView(sear, undefined, T0)).toEqual({ left: 240, share: 1, running: false, sub: 'Start the timer' });
  });

  it('counts down from the clock once started', () => {
    const started = follow(SALMON, idle, { type: 'timer', now: T0 });
    expect(started.timers).toEqual({ 2: { left: 240, endsAt: T0 + 240_000 } });
    expect(timerView(sear, started.timers[2], T0 + 77_000)).toEqual({ left: 163, share: expect.closeTo(163 / 240, 5), running: true, sub: 'Tap to pause' });
  });

  it('pauses with what is left and goes on from there', () => {
    const started = follow(SALMON, idle, { type: 'timer', now: T0 });
    const paused = follow(SALMON, started, { type: 'timer', now: T0 + 77_000 });
    expect(paused.timers[2]).toEqual({ left: 163, endsAt: null });
    // However long the pause, the same time is left.
    expect(timerView(sear, paused.timers[2], T0 + 500_000)).toEqual({ left: 163, share: expect.closeTo(163 / 240, 5), running: false, sub: 'Paused' });
    const resumed = follow(SALMON, paused, { type: 'timer', now: T0 + 500_000 });
    expect(resumed.timers[2]).toEqual({ left: 163, endsAt: T0 + 663_000 });
    expect(timerView(sear, resumed.timers[2], T0 + 600_000).left).toBe(63);
  });

  it('is up when its time has passed, and starts over on the next tap', () => {
    const started = follow(SALMON, idle, { type: 'timer', now: T0 });
    expect(due(started, T0 + 239_000)).toEqual({ rest: false, timers: [] });
    expect(due(started, T0 + 240_000)).toEqual({ rest: false, timers: [2] });
    const ended = follow(SALMON, started, { type: 'tick', now: T0 + 241_000 });
    expect(ended.timers[2]).toEqual({ left: 0, endsAt: null });
    expect(timerView(sear, ended.timers[2], T0 + 241_000)).toEqual({ left: 0, share: 0, running: false, sub: 'Time is up' });
    const again = follow(SALMON, ended, { type: 'timer', now: T0 + 300_000 });
    expect(again.timers[2]).toEqual({ left: 240, endsAt: T0 + 540_000 });
  });

  it('starts over when it is tapped after its time, before a tick has said so', () => {
    const started = follow(SALMON, idle, { type: 'timer', now: T0 });
    expect(timerView(sear, started.timers[2], T0 + 300_000)).toMatchObject({ left: 0, running: false, sub: 'Time is up' });
    expect(follow(SALMON, started, { type: 'timer', now: T0 + 300_000 }).timers[2]).toEqual({ left: 240, endsAt: T0 + 540_000 });
  });

  it('keeps counting while another step is read', () => {
    const started = follow(SALMON, idle, { type: 'timer', now: T0 });
    const ahead = follow(SALMON, started, { type: 'next', now: T0 + 10_000 });
    expect(ahead.at).toBe(3);
    expect(ahead.timers[2]).toEqual({ left: 240, endsAt: T0 + 240_000 });
    expect(due(ahead, T0 + 240_000).timers).toEqual([2]);
  });

  it('changes nothing on a step with no timer', () => {
    const state = startFollow(SALMON, 0, T0);
    expect(follow(SALMON, state, { type: 'timer', now: T0 })).toBe(state);
  });
});

describe('the clock', () => {
  it('writes minutes and seconds', () => {
    expect(mmss(0)).toBe('0:00');
    expect(mmss(96)).toBe('1:36');
    expect(mmss(1450)).toBe('24:10');
    expect(mmss(59.9)).toBe('0:59');
    expect(mmss(-4)).toBe('0:00');
    expect(mmss(3725)).toBe('1:02:05');
  });

  it('counts while the player is open, from the clock', () => {
    const state = startFollow(PUSH, 0, T0);
    expect(elapsed(state, T0)).toBe(0);
    expect(elapsed(state, T0 + 96_400)).toBe(96);
  });

  it('stops at the last page, and goes on without the time spent there after going back', () => {
    const finished = follow(PUSH, startFollow(PUSH, 4, T0), { type: 'next', now: T0 + 100_000 });
    expect(finished).toMatchObject({ at: 5, finishedAt: T0 + 100_000 });
    expect(elapsed(finished, T0 + 400_000)).toBe(100);
    const back = follow(PUSH, finished, { type: 'previous', now: T0 + 400_000 });
    expect(back).toMatchObject({ at: 4, finishedAt: null });
    expect(elapsed(back, T0 + 405_000)).toBe(105);
  });
});

describe('finishing', () => {
  it('goes to the last page and stops what was still counting', () => {
    const cooking = run(SALMON, startFollow(SALMON, 2, T0), { type: 'timer', now: T0 }, { type: 'finish', now: T0 + 40_000 });
    expect(cooking.at).toBe(6);
    expect(cooking.finishedAt).toBe(T0 + 40_000);
    expect(cooking.timers[2]).toEqual({ left: 200, endsAt: null });
    expect(due(cooking, T0 + 999_000)).toEqual({ rest: false, timers: [] });
  });

  it('is what Next does on the last step', () => {
    const state = run(SALMON, startFollow(SALMON, 5, T0), { type: 'next', now: T0 + 9_000 });
    expect(state).toMatchObject({ at: 6, finishedAt: T0 + 9_000 });
  });

  it('titles the page by what was made', () => {
    expect(finishTitle('workout')).toBe('Done');
    expect(finishTitle('recipe')).toBe('Dinner is ready');
  });

  it('counts a workout in sets and a recipe in steps', () => {
    let workout = startFollow(PUSH, 0, T0);
    workout = { ...workout, sets: { 0: 4, 1: 3, 2: 3, 3: 2, 4: 9 } };
    workout = follow(PUSH, workout, { type: 'finish', now: T0 + 1_450_000 });
    expect(finishStats(PUSH, workout, T0 + 2_000_000)).toEqual([
      { value: '15 of 16', label: 'sets done' },
      { value: '24:10', label: 'time taken' },
    ]);
    const recipe = follow(SALMON, startFollow(SALMON, 0, T0), { type: 'finish', now: T0 + 61_000 });
    expect(finishStats(SALMON, recipe, T0 + 61_000)).toEqual([
      { value: '6 of 6', label: 'steps' },
      { value: '1:01', label: 'time taken' },
    ]);
  });

  it('counts a workout with no sets in steps', () => {
    const data: FollowAlongData = { ...PUSH, sections: [{ title: 'Circuit', steps: [step({ duration_seconds: 60 }), step({ duration_seconds: 60 })] }] };
    const done = follow(data, startFollow(data, 0, T0), { type: 'finish', now: T0 + 120_000 });
    expect(finishStats(data, done, T0 + 120_000)[0]).toEqual({ value: '2 of 2', label: 'steps' });
  });
});

describe('the offer to do it again', () => {
  // Sunday, December 20, 2026, mid-morning in Chicago.
  const today = new Date('2026-12-20T16:00:00Z');

  it('puts a full workout four days on at 7, every week', () => {
    expect(againOffer('workout', 25, today, 'America/Chicago')).toEqual({ question: 'Do this again Thursday?', dateLine: 'Thu, Dec 24 · 7:00 AM', due_date: '2026-12-24', due_time: '07:00', repeats: 'weekly' });
    expect(againOffer('workout', 10, today, 'America/Chicago').due_date).toBe('2026-12-24');
    expect(againOffer('workout', null, today, 'America/Chicago')).toMatchObject({ question: 'Do this again Thursday?', due_date: '2026-12-24', repeats: 'weekly' });
  });

  it('puts a short workout tomorrow at 7, every week', () => {
    expect(againOffer('workout', 6, today, 'America/Chicago')).toEqual({ question: 'Do this again tomorrow?', dateLine: 'Tomorrow · 7:00 AM', due_date: '2026-12-21', due_time: '07:00', repeats: 'weekly' });
    expect(againOffer('workout', 9, today, 'America/Chicago').due_date).toBe('2026-12-21');
  });

  it('puts a recipe a week on at 6 in the evening, once', () => {
    expect(againOffer('recipe', 25, today, 'America/Chicago')).toEqual({ question: 'Cook this again next week?', dateLine: 'Sun, Dec 27 · 6:00 PM', due_date: '2026-12-27', due_time: '18:00', repeats: null });
  });

  it('counts from the person’s own day', () => {
    // Already Monday in Tokyo.
    expect(againOffer('workout', 25, today, 'Asia/Tokyo')).toMatchObject({ question: 'Do this again Friday?', dateLine: 'Fri, Dec 25 · 7:00 AM', due_date: '2026-12-25' });
    // Across the end of the year.
    expect(againOffer('recipe', null, new Date('2026-12-29T18:00:00Z'), 'America/Chicago')).toMatchObject({ dateLine: 'Tue, Jan 5 · 6:00 PM', due_date: '2027-01-05' });
  });

  it('names the reminder after the save', () => {
    expect(againTitle('  Miso butter\n salmon ')).toBe('Miso butter salmon');
    expect(againTitle(null)).toBe('Do this again');
    expect(againTitle('  ')).toBe('Do this again');
  });

  it('knows when it was already taken', () => {
    const title = 'A 25-minute push day with two dumbbells';
    const row = { id: 'r1', title, due_date: '2026-12-24', due_time: '07:00:00', status: 'open', created_via: 'manual' };
    expect(againAdded([row], title)).toBe(true);
    // A weekly one has moved on to another day and is still the same reminder.
    const moved = { ...row, due_date: '2026-12-31' };
    expect(againAdded([moved], title)).toBe(true);
    // Once it is done, or gone, the offer is made again.
    expect(againAdded([{ ...row, status: 'done' }], title)).toBe(false);
    expect(againAdded([], title)).toBe(false);
    // Scribe's own suggestion and a reminder for something else are not this one.
    expect(againAdded([{ ...row, created_via: 'suggestion' }], title)).toBe(false);
    expect(againAdded([{ ...row, title: 'Buy miso' }], title)).toBe(false);
  });
});

describe('the chip that plays the video', () => {
  it('names the moment the step is shown', () => {
    expect(watchLabel(flatSteps(PUSH)[1])).toBe('Watch at 0:12');
    expect(watchLabel(step({ t_seconds: 0 }))).toBe('Watch at 0:00');
    expect(watchLabel(step())).toBeNull();
  });
});

describe('ticking an ingredient', () => {
  it('flips that one and leaves the rest', () => {
    const ticked = toggleIngredient(SALMON, 1);
    expect(ticked.ingredients.map((entry) => entry.done)).toEqual([false, true, false, false, false, false, false, false]);
    expect(SALMON.ingredients[1].done).toBe(false);
    expect(toggleIngredient(ticked, 1).ingredients[1].done).toBe(false);
  });

  it('changes nothing for a row that is not there', () => {
    expect(toggleIngredient(SALMON, 40)).toBe(SALMON);
  });
});
