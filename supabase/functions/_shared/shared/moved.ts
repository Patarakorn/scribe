// GENERATED from packages/shared/src/moved.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// A reminder that came from a save belongs to that save's Areas (PRD 6.10). It is given them when
// it is added, and nothing records that they were inherited. So when the save moves (M13), a
// reminder follows it only if its Areas are still exactly the ones the save had: one the person
// filed somewhere else by hand stays where they put it.

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id) => b.includes(id));

/** The reminders that take the save's new Areas. `was` and `now` are the save's Areas before and after. */
export function remindersThatFollow(input: { was: readonly string[]; now: readonly string[]; reminders: readonly { id: string; area_ids: readonly string[] }[] }): string[] {
  const { was, now, reminders } = input;
  if (was.length === 0 || now.length === 0 || same(was, now)) return [];
  return reminders.filter((reminder) => same(reminder.area_ids, was)).map((reminder) => reminder.id);
}
