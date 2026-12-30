// The stand-in model for local runs and tests. See packages/shared/src/fake-ai.ts.
import { fakeAreaSummaryRaw, fakeChaptersRaw, fakeCoverPick, fakeDeckNotesRaw, fakeEmbedding, fakeExtract, fakeGoalMatchRaw, fakeRelateRaw, fakeSlideMatchRaw, fakeTranscript, fakeTriageRaw, fakeUnderstandRaw } from '@scribe/shared/fake-ai';
import { EMBEDDING_DIMENSIONS } from '@scribe/shared/models';

import { type Ai, PermanentError } from './types';

const usage = { model: 'stand-in', input_tokens: 0, output_tokens: 0 };
const FAILED = 'Something went wrong while reading this.';

/** A one-pixel JPEG, used when no sample pictures were handed in. */
const PIXEL = Uint8Array.from(
  atob(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/yQALCAABAAEBAREA/8wABgAQEAX/2gAIAQEAAD8A0s8g/9k=',
  ),
  (char) => char.charCodeAt(0),
);

export type FakeAiOptions = {
  /** Sample cover pictures for local runs: called with the prompt and which picture of the batch this is. */
  samplePicture?: (prompt: string, index: number) => Promise<Uint8Array> | Uint8Array;
};

export function createFakeAi(options: FakeAiOptions = {}): Ai {
  return {
    async read(input) {
      try {
        return { text: fakeExtract({ type: input.type, text: null, width: input.width, height: input.height, attempt: input.attempt, pages: input.pages }).text, usage };
      } catch {
        // Permanent, so the failed row shows at once instead of after the step's retries.
        throw new PermanentError(FAILED);
      }
    },
    checkText(input) {
      try {
        fakeExtract({ type: input.type, text: input.text, width: null, height: null, attempt: input.attempt });
      } catch {
        throw new PermanentError(FAILED);
      }
    },
    async understand(input) {
      const raw = fakeUnderstandRaw({ type: input.type, rawText: input.rawText, width: input.width, height: input.height, areas: input.areas, today: input.today, contextNote: input.contextNote, title: input.title, notes: input.notes, goals: input.goals, linkedChats: input.linkedChats, combined: input.combined, attached: input.attached, deckPages: input.deckPages, filed: input.filed, places: input.places });
      return { raw, usage };
    },
    async transcribe(input) {
      return { text: fakeTranscript(input.ord, input.overlap), usage };
    },
    async triage(input) {
      return { raw: fakeTriageRaw({ type: input.type, text: input.text, areas: input.areas, today: input.today }), usage };
    },
    async relate(input) {
      return { raw: fakeRelateRaw(input), usage };
    },
    async summarizeArea(input) {
      return { raw: fakeAreaSummaryRaw({ summary: input.summary, title: input.save.title }), usage };
    },
    async matchGoal(input) {
      return { raw: fakeGoalMatchRaw(input), usage };
    },
    async deckNotes(input) {
      return { raw: fakeDeckNotesRaw({ pages: input.pages.map((page) => ({ n: page.n, text: page.text })) }), usage };
    },
    async matchSlides(input) {
      return { raw: fakeSlideMatchRaw(input), usage };
    },
    async chapter(input) {
      return { raw: fakeChaptersRaw(input), usage };
    },
    async embed(texts) {
      return { vectors: texts.map((text) => fakeEmbedding(text, EMBEDDING_DIMENSIONS)), usage };
    },
    async pickCover(input) {
      return { raw: fakeCoverPick(input), usage };
    },
    async paint(input) {
      const images: Uint8Array[] = [];
      // Each picture differs by a trailing byte, so four alternates are four files.
      for (let index = 0; index < input.count; index++) images.push((await options.samplePicture?.(input.prompt, index)) ?? Uint8Array.from([...PIXEL, index]));
      return { images, usage };
    },
  };
}
