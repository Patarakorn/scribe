// The compose sheet (M13): what was picked, what the person wrote about it, and what Save sends.
// No React and nothing native here, so it can be tested.
//
// One thing picked is one save, and what is written is its note. Several photos with a shared
// context become one save, each photo keeping its own note beside it; without a shared context
// each photo is its own save, as before. PDFs are never made into one: each is its own save, and
// a shared context is each one's note (the decision taken with Perce names photos).
import { MAX_CONTEXT_NOTE_CHARS } from '@scribe/shared/capture';

import { pickedType, type SourceKey } from '@/lib/capture-logic';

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

/** The most a picker hands over at once, photos or files. */
export const PICK_LIMIT = 20;

/** The PDFs picked in Files, in the order picked, each its own save (the sheet says so). */
export function pickedFiles(assets: readonly { uri: string; name?: string | null }[]): ComposeInput[] {
  return assets.slice(0, PICK_LIMIT).map((asset) => ({ uri: asset.uri, fileName: asset.name ?? null, type: 'document' }));
}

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

/** Only photos and screenshots are made into one save. With a PDF among them, each stays its own. */
const allPictures = (attachments: readonly ComposeAttachment[]) => attachments.every((entry) => entry.type !== 'document');

export function composePlan(state: ComposeState): ComposePlan {
  const context = state.context.trim() || null;
  // A save of its own takes the shared context as its note, with the line written under it after it.
  const own = (entry: ComposeAttachment) => clip([context, entry.note.trim()].filter(Boolean).join('\n')) || null;
  if (state.attachments.length <= 1) return { mode: 'single', context: null, saves: state.attachments.map((entry) => ({ key: entry.key, note: own(entry) })) };
  if (context && allPictures(state.attachments)) return { mode: 'together', context, saves: state.attachments.map((entry) => ({ key: entry.key, note: entry.note.trim() || null })) };
  return { mode: 'separate', context: null, saves: state.attachments.map((entry) => ({ key: entry.key, note: own(entry) })) };
}

/** True once anything is written: from then on the sheet is not thrown away by a swipe or a tap beside it. */
export function composeWritten(state: ComposeState): boolean {
  return state.context.trim().length > 0 || state.attachments.some((entry) => entry.note.trim().length > 0);
}

/**
 * Save is taken once for each time the sheet opens: the sheet is still on screen while it closes,
 * and a second tap then must not save everything again. Returns whether this tap is the first.
 */
export function saveGate(): (openingId: string) => boolean {
  let taken: string | null = null;
  return (openingId) => {
    if (taken === openingId) return false;
    taken = openingId;
    return true;
  };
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
  const placeholder = 'What are these, or what are they for?';
  if (!allPictures(state.attachments)) return { title: label, placeholder, hint: 'Each file is its own save. What you write here goes with every one.', save: `Save ${label}`, notes: true };
  const together = state.context.trim().length > 0;
  return {
    title: label,
    placeholder,
    hint: together ? `These ${label} will be saved as one.` : 'With context, these are saved as one. Without it, each photo is its own save.',
    save: together ? 'Save as one' : `Save ${label}`,
    notes: true,
  };
}

// ------------------------------------------------------------ "Add to this save" (M14)

/**
 * What can be added to a save from its menu: a photo, a PDF, a note or a voice note. A link, an
 * AI chat and a long recording are saves of their own, as the plan settled.
 */
export const ADD_SOURCES: readonly SourceKey[] = ['camera', 'photos', 'files', 'note', 'voice'];

/** The compose sheet's words when what was picked is added to a save. `count` is how many things were picked. */
export function addCopy(count: number): Omit<ComposeCopy, 'notes'> {
  return {
    title: 'Add to this save',
    placeholder: count <= 1 ? 'What is this, or what is it for?' : 'What are these, or what are they for?',
    hint: 'Optional. It goes with what you add.',
    save: count <= 1 ? 'Add' : `Add ${count}`,
  };
}

/** What Add sends: each thing picked is a page of the save, and what was written goes with every one. */
export function addPlan(state: ComposeState): ComposeSave[] {
  const context = clip(state.context.trim()) || null;
  return state.attachments.map((entry) => ({ key: entry.key, note: context }));
}
