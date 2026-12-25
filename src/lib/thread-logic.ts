// The thread view (PRD 7.6): the caption over the conversation, code pulled out of answers,
// and long answers shown by their first paragraph until opened.
import { shortDate } from '@scribe/shared/dates';

export function threadCaption(assistant: string, capturedAt: string, messages: number, timeZone: string): string {
  return `${assistant} · ${shortDate(new Date(capturedAt), timeZone)} · ${messages} ${messages === 1 ? 'message' : 'messages'}`;
}

export type Segment = { kind: 'text' | 'code'; text: string };

/** Splits an answer at its ``` fences. The language tag on the opening fence is dropped. */
export function codeSegments(text: string): Segment[] {
  const out: Segment[] = [];
  const fence = /```[^\n`]*\n([\s\S]*?)```/g;
  let last = 0;
  for (let match = fence.exec(text); match; match = fence.exec(text)) {
    const before = text.slice(last, match.index).trim();
    if (before) out.push({ kind: 'text', text: before });
    const code = match[1].replace(/\n+$/, '');
    if (code) out.push({ kind: 'code', text: code });
    last = match.index + match[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) out.push({ kind: 'text', text: rest });
  return out;
}

export const LONG_ANSWER = 300;

/** The first paragraph of a long answer, or null when the answer is short enough to show whole. */
export function collapsed(text: string): string | null {
  if (text.length <= LONG_ANSWER) return null;
  return text.split(/\n{2,}/)[0].replace(/```[\s\S]*$/, '').trim() || text.slice(0, LONG_ANSWER);
}
