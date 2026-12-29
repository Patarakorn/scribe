// The compose sheet (M13): what was picked, what the person wrote about it, and what Save sends.
// No React and nothing native here, so it can be tested.
//
// One thing picked is one save, and what is written is its note. Several photos with a shared
// context become one save, each photo keeping its own note beside it; without a shared context
// each photo is its own save, as before.
import { MAX_CONTEXT_NOTE_CHARS } from '@scribe/shared/capture';

import { pickedType } from '@/lib/capture-logic';

export type ComposeKind = 'screenshot' | 'photo' | 'document';

/** Something to attach, as a picker, the camera or another app hands it over. */
export type ComposeInput = { uri: string; type?: ComposeKind; fileName?: string | null; mimeType?: string | null };

export type ComposeAttachment = {
  /** Stable while the sheet is open, so a note stays with its photo when another is taken out. */
  key: string;
  uri: string;
  type: ComposeKind;
  name: string | null;
  /** What the person wrote under this one. */
  note: string;
};

export type ComposeState = { attachments: ComposeAttachment[]; context: string };

const clip = (text: string) => text.slice(0, MAX_CONTEXT_NOTE_CHARS);

export function startCompose(inputs: readonly ComposeInput[], options: { context?: string } = {}): ComposeState {
  return {
    context: clip(options.context ?? ''),
    attachments: inputs.map((input, index) => ({ key: `p${index + 1}`, uri: input.uri, type: input.type ?? pickedType(input), name: input.fileName?.trim() || null, note: '' })),
  };
}

export function withContext(state: ComposeState, text: string): ComposeState {
  return { ...state, context: clip(text) };
}

export function withNote(state: ComposeState, key: string, text: string): ComposeState {
  if (!state.attachments.some((entry) => entry.key === key)) return state;
  return { ...state, attachments: state.attachments.map((entry) => (entry.key === key ? { ...entry, note: clip(text) } : entry)) };
}

export function without(state: ComposeState, key: string): ComposeState {
  return { ...state, attachments: state.attachments.filter((entry) => entry.key !== key) };
}

export type ComposeSave = { key: string; note: string | null };
/**
 * `single`: one save, whose note is what was written. `separate`: one save per attachment.
 * `together`: one save made of all of them, with `context` as its note.
 */
export type ComposePlan = { mode: 'single' | 'separate' | 'together'; context: string | null; saves: ComposeSave[] };

export function composePlan(state: ComposeState): ComposePlan {
  const context = state.context.trim() || null;
  // The last photo left keeps the line written under it while the others were still there.
  const only = (entry: ComposeAttachment) => clip([context, entry.note.trim()].filter(Boolean).join('\n')) || null;
  if (state.attachments.length <= 1) return { mode: 'single', context: null, saves: state.attachments.map((entry) => ({ key: entry.key, note: only(entry) })) };
  const saves = state.attachments.map((entry) => ({ key: entry.key, note: entry.note.trim() || null }));
  return context ? { mode: 'together', context, saves } : { mode: 'separate', context: null, saves };
}

/** "3 photos", "2 screenshots", "2 files": what several attachments are called together. */
function countLabel(attachments: readonly ComposeAttachment[]): string {
  const kinds = new Set(attachments.map((entry) => entry.type));
  const noun = kinds.has('document') ? 'files' : kinds.size === 1 && kinds.has('screenshot') ? 'screenshots' : 'photos';
  return `${attachments.length} ${noun}`;
}

/** What the card that follows calls photos saved as one: "3 photos as one". */
export function togetherLabel(state: ComposeState): string {
  return `${countLabel(state.attachments)} as one`;
}

export type ComposeCopy = {
  title: string;
  placeholder: string;
  hint: string;
  save: string;
  /** Whether each attachment has a note field of its own under it. */
  notes: boolean;
};

export function composeCopy(state: ComposeState): ComposeCopy {
  if (state.attachments.length <= 1) {
    return { title: 'Add context', placeholder: 'What is this, or what is it for?', hint: 'Optional. It helps Scribe file this and write it up.', save: 'Save', notes: false };
  }
  const label = countLabel(state.attachments);
  const together = state.context.trim().length > 0;
  return {
    title: label,
    placeholder: 'What are these, or what are they for?',
    hint: together ? `These ${label} will be saved as one.` : `With context, these are saved as one. Without it, each ${label.endsWith('files') ? 'file' : 'photo'} is its own save.`,
    save: together ? 'Save as one' : `Save ${label}`,
    notes: true,
  };
}
