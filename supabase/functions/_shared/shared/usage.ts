// GENERATED from packages/shared/src/usage.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The day's limits (PRD 14). A day is the person's own calendar day, so every limit starts
// again at their midnight. Questions, web searches and covers are counted where they are used
// (chat.ts, covers.ts); captures and recording are counted here.
import { addDays, dayStart, localDate } from './dates.ts';

export const CAPTURES_PER_DAY = 100;
/** Eight hours of recording a day, across every recording. One recording stops at six (recording.ts). */
export const RECORDING_SECONDS_PER_DAY = 8 * 60 * 60;

export type LimitKind = 'captures' | 'questions' | 'recording';
/** What the server names in a 429 for a capture. */
export type CaptureLimit = 'captures' | 'recording';

export const LIMIT_RESETS = 'It resets at midnight.';

/** The toast of the Capture limit board. The other kinds are not drawn and follow its words. */
export function limitMessage(kind: LimitKind): { text: string; sub: string } {
  return { text: `That’s today’s limit for ${kind}.`, sub: LIMIT_RESETS };
}

/** Not drawn: a running recording that reaches the day's eight hours. In the words of the six-hour stop. */
export const RECORDING_DAY_STOP = 'Stopped at 8 hours, today’s limit for recording.';

/** How long until the day turns where the person is. An unknown zone is read as UTC. */
export function msUntilLocalMidnight(now: Date, timeZone: string): number {
  const tomorrow = addDays(localDate(now, timeZone), 1);
  return Math.max(0, dayStart(tomorrow, timeZone).getTime() - now.getTime());
}
