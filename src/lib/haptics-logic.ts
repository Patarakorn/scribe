// Which haptic an event gives (PRD section 9): light on a tick and a chip, medium on a save, a
// reminder created and a reminder completed. Nothing native here, so it can be tested.

export const HAPTIC_EVENTS = ['tick', 'toggle', 'saved', 'reminderCreated', 'reminderCompleted', 'picked', 'refused'] as const;
export type HapticEvent = (typeof HAPTIC_EVENTS)[number];
export type HapticKind = 'light' | 'medium' | 'selection' | 'warning';

const KINDS: Record<HapticEvent, HapticKind> = {
  tick: 'light',
  toggle: 'light',
  saved: 'medium',
  reminderCreated: 'medium',
  reminderCompleted: 'medium',
  // Not in the table: the system's own feedback for a choice among several, and for a refusal.
  picked: 'selection',
  refused: 'warning',
};

export function hapticFor(event: HapticEvent): HapticKind {
  return KINDS[event];
}
