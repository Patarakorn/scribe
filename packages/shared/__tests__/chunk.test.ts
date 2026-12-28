import { describe, expect, it } from 'vitest';

import { CHUNK_CHARS, chunkText, chunkTranscript } from '../src/chunk';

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

describe('chunkTranscript', () => {
  const segments = Array.from({ length: 120 }, (_, i) => ({ t: i * 12, text: sentence(i) }));

  it('returns nothing for an empty transcript', () => {
    expect(chunkTranscript([])).toEqual([]);
    expect(chunkTranscript([{ t: 4, text: '  ' }])).toEqual([]);
  });

  it('groups lines into chunks that each start at a line’s time', () => {
    const chunks = chunkTranscript(segments);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.map((chunk) => chunk.ord)).toEqual(chunks.map((_, index) => index));
    expect(chunks[0].t_start_seconds).toBe(0);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_CHARS * 1.15);
      expect(segments.some((segment) => segment.t === chunk.t_start_seconds && chunk.content.startsWith(segment.text))).toBe(true);
    }
    const starts = chunks.map((chunk) => chunk.t_start_seconds!);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('does not overlap, so a search hit has exactly one time, and loses nothing', () => {
    const chunks = chunkTranscript(segments);
    expect(chunks.map((chunk) => chunk.content).join(' ')).toBe(segments.map((segment) => segment.text).join(' '));
  });

  it('puts the lines before the transcript (title, caption) in the first chunk when asked', () => {
    const chunks = chunkTranscript([{ t: 3, text: 'Welcome.' }], 'What an agent harness actually does. By Agent Lab.');
    expect(chunks).toEqual([{ ord: 0, content: 'What an agent harness actually does. By Agent Lab.\nWelcome.', t_start_seconds: 3 }]);
  });

  it('plain text chunks carry no time', () => {
    expect(chunkText('Eggs, milk.')[0].t_start_seconds ?? null).toBeNull();
  });
});
