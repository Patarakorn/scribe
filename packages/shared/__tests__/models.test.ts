import { describe, expect, it } from 'vitest';

import { EMBEDDING_DIMENSIONS, MODELS } from '../src/models';

describe('MODELS', () => {
  it('holds the model IDs from PRD section 3.6', () => {
    expect(MODELS.chat).toBe('gpt-6.2-sol');
    expect(MODELS.vision).toBe('gpt-6.1-terra');
    expect(MODELS.triage).toBe('gpt-6-luna');
    expect(MODELS.embedding).toBe('text-embedding-3-small');
    expect(EMBEDDING_DIMENSIONS).toBe(1536);
    expect(MODELS.image).toBe('gpt-image-2.6-flare');
  });
});
