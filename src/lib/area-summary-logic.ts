// "What goes here" in the Area menu (M13): the summary Scribe keeps of an Area, which the person
// may rewrite. No React here.
import { AREA_SUMMARY_MAX } from '@scribe/shared/area-summary';

export { AREA_SUMMARY_MAX };

export type SummaryPatch = { summary: string | null; summary_edited: boolean };

/**
 * What to save when the menu closes, or null when the field was left as it was. What the person
 * writes is theirs, and Scribe stops changing it; an emptied field hands it back to Scribe.
 */
export function summaryPatch(typed: string, area: { summary?: string | null; summary_edited?: boolean }): SummaryPatch | null {
  const text = typed.replace(/\s+/g, ' ').trim().slice(0, AREA_SUMMARY_MAX);
  const before = (area.summary ?? '').trim();
  if (text === before) return null;
  return text ? { summary: text, summary_edited: true } : { summary: null, summary_edited: false };
}
