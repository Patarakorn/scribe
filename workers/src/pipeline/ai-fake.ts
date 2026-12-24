// The stand-in model for local runs and tests. See packages/shared/src/fake-ai.ts.
import { fakeEmbedding, fakeExtract, fakeUnderstandRaw } from '@scribe/shared/fake-ai';
import { EMBEDDING_DIMENSIONS } from '@scribe/shared/models';

import { type Ai, PermanentError } from './types';

const usage = { model: 'stand-in', input_tokens: 0, output_tokens: 0 };
const FAILED = 'Something went wrong while reading this.';

export function createFakeAi(): Ai {
  return {
    async read(input) {
      try {
        return { text: fakeExtract({ type: input.type, text: null, width: input.width, height: input.height, attempt: input.attempt }).text, usage };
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
      const raw = fakeUnderstandRaw({ type: input.type, rawText: input.rawText, width: input.width, height: input.height, areas: input.areas, today: input.today });
      return { raw, usage };
    },
    async embed(texts) {
      return { vectors: texts.map((text) => fakeEmbedding(text, EMBEDDING_DIMENSIONS)), usage };
    },
  };
}
