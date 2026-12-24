import { describe, expect, it } from 'vitest';

import { CHUNK_CHARS, chunkText } from '../src/chunk';

const sentence = (n: number) => `Sentence number ${n} talks about broth, burners and who brings what.`;
const long = Array.from({ length: 200 }, (_, i) => sentence(i)).join(' ');

describe('chunkText', () => {
  it('returns nothing for empty text', () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('   \n ')).toEqual([]);
  });

  it('keeps a short text as one chunk, trimmed', () => {
    expect(chunkText('  Eggs, milk, scallions.  ')).toEqual([{ ord: 0, content: 'Eggs, milk, scallions.' }]);
  });

  it('splits long text into numbered chunks of about 400 tokens', () => {
    const chunks = chunkText(long);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks.map((chunk) => chunk.ord)).toEqual(chunks.map((_, index) => index));
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_CHARS * 1.15);
  });

  it('overlaps neighbours by about 15% and loses nothing', () => {
    const chunks = chunkText(long);
    for (let i = 1; i < chunks.length; i++) {
      const head = chunks[i].content.slice(0, 60);
      expect(chunks[i - 1].content).toContain(head);
    }
    for (let n = 0; n < 200; n++) {
      expect(chunks.some((chunk) => chunk.content.includes(sentence(n)))).toBe(true);
    }
  });

  it('breaks at sentence ends, not inside words', () => {
    for (const chunk of chunkText(long)) {
      expect(chunk.content.startsWith('Sentence number')).toBe(true);
      expect(chunk.content.endsWith('what.')).toBe(true);
    }
  });

  it('still splits text that has no sentence ends', () => {
    const chunks = chunkText('x'.repeat(CHUNK_CHARS * 3));
    expect(chunks.length).toBeGreaterThanOrEqual(3);
  });
});
