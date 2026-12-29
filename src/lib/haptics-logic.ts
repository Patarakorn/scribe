// Which haptic an event gives (PRD section 9): light on a tick and a chip, medium on a save, a
// reminder created and a reminder completed. Nothing native here, so it can be tested.

export const HAPTIC_EVENTS = ['tick', 'toggle', 'saved', 'reminderCreated', 'reminderCompleted', 'picked', 'held', 'settled', 'removed', 'finished', 'timerEnded', 'refused'] as const;
export type HapticEvent = (typeof HAPTIC_EVENTS)[number];
export type HapticKind = 'light' | 'medium' | 'selection' | 'success' | 'warning';

const KINDS: Record<HapticEvent, HapticKind> = {
  tick: 'light',
  toggle: 'light',
  saved: 'medium',
  reminderCreated: 'medium',
  reminderCompleted: 'medium',
  // Not in the table. A choice among several (a slide, a pin, a step) is the system's own selection tick.
  picked: 'selection',
  // A long press that opens a menu, and a sheet catching one of its heights.
  held: 'light',
  settled: 'light',
  // Something deleted, which Undo can bring back.
  removed: 'medium',
  // A routine finished or a rest over; a timer that ran out; something the app would not do.
  finished: 'success',
  timerEnded: 'warning',
  refused: 'warning',
};

export function hapticFor(event: HapticEvent): HapticKind {
  return KINDS[event];
}
