// Following a workout or a recipe one step at a time (PRD 7.3): where the person is, the sets
// ticked, the rest and the timers, and every word the overview and the player show. Pure, so it is
// tested without a phone.
//
// Nothing here counts ticks. A rest, a timer and the clock each remember a moment and are read
// against the time now, so a locked phone or a backgrounded app does not make them drift.
import { addDays, localDate } from '@scribe/shared/dates';
import { clockLabel } from '@scribe/shared/links';
import { clock, weekdayDate } from '@scribe/shared/reminder-labels';
import type { FollowAlongData, FollowStep } from '@scribe/shared/understand';

type Kind = FollowAlongData['kind'];

// ---------------------------------------------------------------- steps

/** A step with its place in the one list across the sections, and the section it is in. */
export type FlatStep = FollowStep & { index: number; section: string };

export function flatSteps(data: FollowAlongData): FlatStep[] {
  const steps: FlatStep[] = [];
  for (const section of data.sections) for (const step of section.steps) steps.push({ ...step, index: steps.length, section: section.title });
  return steps;
}

const stepCount = (data: FollowAlongData) => data.sections.reduce((count, section) => count + section.steps.length, 0);

/** The page the player opens on: a recipe's ingredients (-1) when it has some, else the first step. */
export const firstPage = (data: FollowAlongData): -1 | 0 => (data.kind === 'recipe' && data.ingredients.length > 0 ? -1 : 0);

/** How many dots a step has. Reps with no number of sets are one set. */
export const setsOf = (step: FollowStep): number => step.sets ?? (step.reps ? 1 : 0);

// ---------------------------------------------------------------- state

/** `left` is in seconds: what the timer started with, or what was left when it was paused. Running while `endsAt` is set. */
export type StepTimer = { left: number; endsAt: number | null };

export type FollowState = {
  /** -1 is the ingredients, 0 to n - 1 a step, n the last page. */
  at: number;
  /** Sets ticked, by step. */
  sets: Record<number, number>;
  rest: { step: number; endsAt: number } | null;
  timers: Record<number, StepTimer>;
  startedAt: number;
  /** Set while the last page is open: the clock stands still there. */
  finishedAt: number | null;
};

export type FollowAction =
  /** A tap on dot `dot` of the step that is open. */
  | { type: 'set'; dot: number; now: number }
  | { type: 'skipRest' }
  /** Time has passed: a rest or a timer whose time is up ends. */
  | { type: 'tick'; now: number }
  /** A tap on the timer: start, pause, go on, or start over once it is up. */
  | { type: 'timer'; now: number }
  | { type: 'next'; now: number }
  | { type: 'previous'; now: number }
  | { type: 'go'; to: number; now: number }
  | { type: 'finish'; now: number };

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** The player as it opens. It opens on a step or on the ingredients, never on the last page. */
export function startFollow(data: FollowAlongData, startAt: number, now: number): FollowState {
  const first = firstPage(data);
  const at = Number.isFinite(startAt) ? clamp(Math.round(startAt), first, stepCount(data) - 1) : first;
  return { at, sets: {}, rest: null, timers: {}, startedAt: now, finishedAt: null };
}

const running = (timer: StepTimer | undefined, now: number): timer is StepTimer & { endsAt: number } => timer !== undefined && timer.endsAt !== null && timer.endsAt > now;
const secondsLeft = (endsAt: number, now: number) => Math.max(0, (endsAt - now) / 1000);

function go(data: FollowAlongData, state: FollowState, to: number, now: number): FollowState {
  const last = stepCount(data);
  if (!Number.isFinite(to)) return state;
  const at = clamp(Math.round(to), firstPage(data), last);
  if (at === state.at) return state;
  // A rest belongs to the step it was started on.
  const moved = { ...state, at, rest: null };
  if (at === last) {
    // Done: whatever was still counting stops with what it had left.
    const timers: Record<number, StepTimer> = {};
    for (const [step, timer] of Object.entries(state.timers)) timers[Number(step)] = timer.endsAt === null ? timer : { left: secondsLeft(timer.endsAt, now), endsAt: null };
    return { ...moved, timers, finishedAt: state.finishedAt ?? now };
  }
  // Back from the last page: the clock goes on, without the time spent looking at the summary.
  if (state.finishedAt !== null) return { ...moved, startedAt: state.startedAt + (now - state.finishedAt), finishedAt: null };
  return moved;
}

/** The player's one way to change. Returns the same state when an action changes nothing. */
export function follow(data: FollowAlongData, state: FollowState, action: FollowAction): FollowState {
  const step = flatSteps(data)[state.at];
  switch (action.type) {
    case 'set': {
      const total = step ? setsOf(step) : 0;
      if (!step || total === 0 || !Number.isFinite(action.dot) || action.dot < 0) return state;
      const done = Math.min(total, state.sets[state.at] ?? 0);
      // A done dot takes the count back to it; any other counts every set up to it.
      const next = action.dot < done ? action.dot : Math.min(total, action.dot + 1);
      const rests = next > done && next < total && step.rest_seconds !== null;
      return { ...state, sets: { ...state.sets, [state.at]: next }, rest: rests ? { step: state.at, endsAt: action.now + (step.rest_seconds as number) * 1000 } : null };
    }
    case 'skipRest':
      return state.rest ? { ...state, rest: null } : state;
    case 'tick': {
      const ended = due(state, action.now);
      if (!ended.rest && ended.timers.length === 0) return state;
      const timers = { ...state.timers };
      for (const index of ended.timers) timers[index] = { left: 0, endsAt: null };
      return { ...state, rest: ended.rest ? null : state.rest, timers };
    }
    case 'timer': {
      const length = step?.duration_seconds ?? null;
      if (!step || length === null) return state;
      const timer = state.timers[state.at];
      const put = (next: StepTimer) => ({ ...state, timers: { ...state.timers, [state.at]: next } });
      if (running(timer, action.now)) return put({ left: secondsLeft(timer.endsAt, action.now), endsAt: null });
      // Paused with time left: it goes on. Never started, or up: it starts from the top.
      const left = timer && timer.endsAt === null && timer.left > 0 ? timer.left : length;
      return put({ left, endsAt: action.now + left * 1000 });
    }
    case 'next':
      return go(data, state, state.at + 1, action.now);
    case 'previous':
      return go(data, state, state.at - 1, action.now);
    case 'go':
      return go(data, state, action.to, action.now);
    case 'finish':
      return go(data, state, stepCount(data), action.now);
  }
}

/** What has run out by `now` and has not been ended yet: the rest, and the steps whose timers are up. */
export function due(state: FollowState, now: number): { rest: boolean; timers: number[] } {
  const timers = Object.entries(state.timers)
    .filter(([, timer]) => timer.endsAt !== null && timer.endsAt <= now)
    .map(([step]) => Number(step));
  return { rest: state.rest !== null && state.rest.endsAt <= now, timers };
}

// ---------------------------------------------------------------- the clock

/** Seconds as "1:36"; from an hour on, "1:02:05". */
export const mmss = (seconds: number): string => clockLabel(seconds);

/** Whole seconds the player has been open. It stands still on the last page. */
export function elapsed(state: FollowState, now: number): number {
  return Math.max(0, Math.floor(((state.finishedAt ?? now) - state.startedAt) / 1000));
}

// ---------------------------------------------------------------- the overview

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const minutes = (total: number | null) => (total ? `${total} min` : null);
/** "3 min", or "45 sec" under a minute. */
const length = (seconds: number) => (seconds < 60 ? `${seconds} sec` : `${Math.round(seconds / 60)} min`);

/** The chips under the title: "25 min", "5 movements" or "6 steps", "Serves 2". */
export function overviewChips(data: FollowAlongData): { total: string | null; count: string; serves: string | null } {
  const steps = stepCount(data);
  return { total: minutes(data.total_minutes), count: data.kind === 'recipe' ? count(steps, 'step', 'steps') : count(steps, 'movement', 'movements'), serves: data.serves?.trim() || null };
}

/** The end of a row: "4 × 8" for sets and reps, "3 min" for a step on a timer. */
export function rowMeta(step: FollowStep): string {
  const what = step.reps?.trim() || (step.duration_seconds ? length(step.duration_seconds) : '');
  if (step.sets && what) return `${step.sets} × ${what}`;
  if (step.sets) return count(step.sets, 'set', 'sets');
  return what;
}

export const startLabel = (data: FollowAlongData): string => (data.kind === 'recipe' ? 'Start cooking' : 'Start');

// ---------------------------------------------------------------- the player's words

/** The line over a page: "Step 2 of 5 · Press", or "Serves 2 · 25 min" over the ingredients. */
export function kicker(data: FollowAlongData, at: number): string {
  if (at === -1) return [data.serves?.trim(), minutes(data.total_minutes)].filter(Boolean).join(' · ');
  const steps = flatSteps(data);
  const step = steps[at];
  return step ? `Step ${at + 1} of ${steps.length} · ${step.section}` : '';
}

export type BarState = 'done' | 'current' | 'ahead';

/** The bar across the top, a segment a step. */
export function progress(data: FollowAlongData, at: number): BarState[] {
  return Array.from({ length: stepCount(data) }, (_, index) => (index < at ? 'done' : index === at ? 'current' : 'ahead'));
}

export function setLabel(total: number, done: number): string {
  if (done < total) return `Set ${done + 1} of ${total}`;
  return total === 1 ? 'Set done' : `All ${total} sets done`;
}

/** The reps as the source says them, written out: "8 reps", "To failure", "30 seconds". */
export function repsLabel(reps: string | null): string {
  const said = reps?.trim() ?? '';
  if (!said) return '';
  if (/^max$/i.test(said)) return 'To failure';
  if (/^\d+$/.test(said)) return count(Number(said), 'rep', 'reps');
  const held = said.match(/^(\d+)\s*s(?:ec(?:ond)?s?)?$/i);
  return held ? count(Number(held[1]), 'second', 'seconds') : said;
}

/** The rest that is counting: whole seconds left, and the share of it left for the bar. */
export function restView(data: FollowAlongData, state: FollowState, now: number): { left: number; share: number } | null {
  if (!state.rest) return null;
  const total = flatSteps(data)[state.rest.step]?.rest_seconds ?? 0;
  const left = secondsLeft(state.rest.endsAt, now);
  return { left: Math.ceil(left), share: total > 0 ? clamp(left / total, 0, 1) : 0 };
}

export type TimerView = { left: number; share: number; running: boolean; sub: 'Start the timer' | 'Tap to pause' | 'Paused' | 'Time is up' };

/** A step's timer as its button shows it. */
export function timerView(step: FollowStep, timer: StepTimer | undefined, now: number): TimerView {
  const total = step.duration_seconds ?? 0;
  if (!timer) return { left: total, share: total > 0 ? 1 : 0, running: false, sub: 'Start the timer' };
  const on = running(timer, now);
  const left = timer.endsAt === null ? timer.left : secondsLeft(timer.endsAt, now);
  return { left: Math.ceil(left), share: total > 0 ? clamp(left / total, 0, 1) : 0, running: on, sub: on ? 'Tap to pause' : left <= 0 ? 'Time is up' : 'Paused' };
}

/** The wide button at the foot of a page. */
export function nextLabel(data: FollowAlongData, at: number): 'Start cooking' | 'Next' | 'Finish' | 'Close' {
  const last = stepCount(data);
  if (at === -1) return 'Start cooking';
  return at >= last ? 'Close' : at === last - 1 ? 'Finish' : 'Next';
}

export const canPrevious = (data: FollowAlongData, at: number): boolean => at > firstPage(data);

/** "Watch at 0:12", for a step the video shows. */
export const watchLabel = (step: FollowStep): string | null => (step.t_seconds === null ? null : `Watch at ${clockLabel(step.t_seconds)}`);

/** A swipe has to travel this far to change the step, as on the boards. */
const SWIPE = 70;
const FLICK = 600;
/** A flick still has to have started to move. */
const FLICK_MIN = 12;

/** What a sideways swipe means: 1 for the next page, -1 for the one before, 0 for neither. Runs on the UI thread. */
export function swipeStep(dx: number, vx: number): -1 | 0 | 1 {
  'worklet';
  const way = dx < 0 ? 1 : -1;
  // The finger's speed the way it has travelled. Flung back, the swipe is taken back.
  const speed = dx < 0 ? -vx : vx;
  if (speed <= -FLICK) return 0;
  if (Math.abs(dx) > SWIPE) return way;
  return Math.abs(dx) >= FLICK_MIN && speed >= FLICK ? way : 0;
}

// ---------------------------------------------------------------- ingredients

/** The person's own tick on one ingredient. */
export function toggleIngredient(data: FollowAlongData, index: number): FollowAlongData {
  if (!data.ingredients[index]) return data;
  return { ...data, ingredients: data.ingredients.map((entry, at) => (at === index ? { ...entry, done: !entry.done } : entry)) };
}

// ---------------------------------------------------------------- the last page

export const finishTitle = (kind: Kind): string => (kind === 'recipe' ? 'Dinner is ready' : 'Done');

/** The two cards: sets done of a workout (steps, when it counts none), every step of a recipe, and the time taken. */
export function finishStats(data: FollowAlongData, state: FollowState, now: number): [{ value: string; label: string }, { value: string; label: string }] {
  const steps = flatSteps(data);
  const all = steps.reduce((sum, step) => sum + setsOf(step), 0);
  const done = steps.reduce((sum, step) => sum + Math.min(setsOf(step), state.sets[step.index] ?? 0), 0);
  const first = data.kind === 'workout' && all > 0 ? { value: `${done} of ${all}`, label: 'sets done' } : { value: `${steps.length} of ${steps.length}`, label: 'steps' };
  return [first, { value: mmss(elapsed(state, now)), label: 'time taken' }];
}

/** A workout shorter than this is one for every day; the offer is for tomorrow. */
const SHORT_WORKOUT_MINUTES = 10;

export type AgainOffer = { question: string; dateLine: string; due_date: string; due_time: string; repeats: 'weekly' | null };

/**
 * The reminder offered on the last page. A workout comes back in four days at 7 in the morning
 * (tomorrow when it is a short one), every week from then; a recipe a week on at 6 in the evening, once.
 */
export function againOffer(kind: Kind, totalMinutes: number | null, today: Date, timeZone: string): AgainOffer {
  const day = localDate(today, timeZone);
  if (kind === 'recipe') {
    const due = addDays(day, 7);
    return { question: 'Cook this again next week?', dateLine: `${weekdayDate(due)} · ${clock('18:00', true)}`, due_date: due, due_time: '18:00', repeats: null };
  }
  const time = clock('07:00', true);
  if (totalMinutes !== null && totalMinutes < SHORT_WORKOUT_MINUTES) {
    return { question: 'Do this again tomorrow?', dateLine: `Tomorrow · ${time}`, due_date: addDays(day, 1), due_time: '07:00', repeats: 'weekly' };
  }
  const due = addDays(day, 4);
  const [year, month, date] = due.split('-').map(Number);
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(new Date(Date.UTC(year, month - 1, date)));
  return { question: `Do this again ${weekday}?`, dateLine: `${weekdayDate(due)} · ${time}`, due_date: due, due_time: '07:00', repeats: 'weekly' };
}

/** The reminder is named after the save. */
export const againTitle = (title: string | null): string => title?.replace(/\s+/g, ' ').trim() || 'Do this again';

type OfferedReminder = { title: string; status: string; created_via: string };

/**
 * The offer was taken before: the save still has an open reminder of its own name, made by hand.
 * The day is not compared: a weekly one has moved on since, and a second one is not wanted.
 */
export function againAdded(reminders: readonly OfferedReminder[], title: string): boolean {
  return reminders.some((row) => row.status === 'open' && row.created_via === 'manual' && row.title === title);
}
