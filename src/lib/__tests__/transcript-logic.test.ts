import { linkRawText } from '@scribe/shared/links';
import { describe, expect, it } from 'vitest';

import { activeChapter, activeLine, chapterLine, hitLabel, searchHits, splitLine, stepHit, transcriptLines } from '@/lib/transcript-logic';

const RAW = linkRawText({
  title: 'What an agent harness actually does',
  author: 'Agent Lab',
  description: null,
  duration_seconds: 848,
  thumbnail_url: null,
  segments: [
    { t: 0, text: 'Thanks for coming.' },
    { t: 42, text: 'Here is the loop. The model proposes an action. The harness runs it.' },
    { t: 134, text: 'So, tools. A tool is described to the model as text.' },
    { t: 160, text: 'The harness decides which calls run without asking.' },
    { t: 545, text: 'Evals. You cannot tune any of this by feel.' },
  ],
  text: null,
  basis: 'transcript',
  credits: 1,
});

describe('the lines of a transcript', () => {
  it('are read from what was kept for the link, with their times', () => {
    const lines = transcriptLines(RAW);
    expect(lines).toHaveLength(5);
    expect(lines[1]).toEqual({ t: 42, text: 'Here is the loop. The model proposes an action. The harness runs it.' });
    expect(lines[4].t).toBe(545);
  });

  it('are none for a save without timed words', () => {
    expect(transcriptLines(null)).toEqual([]);
    expect(transcriptLines('Just a note.')).toEqual([]);
  });
});

describe('searching a transcript', () => {
  const lines = transcriptLines(RAW);

  it('finds every match, in order, whatever the capitals', () => {
    const hits = searchHits(lines, 'harness');
    expect(hits).toEqual([
      { line: 1, start: 52, end: 59 },
      { line: 3, start: 4, end: 11 },
    ]);
    expect(searchHits(lines, 'THE MODEL')).toHaveLength(2);
    expect(searchHits(lines, 'the').length).toBeGreaterThan(3);
  });

  it('finds nothing for an empty search or a word that is not there', () => {
    expect(searchHits(lines, '')).toEqual([]);
    expect(searchHits(lines, '   ')).toEqual([]);
    expect(searchHits(lines, 'sub-agents')).toEqual([]);
  });

  it('says where the reader is among the matches', () => {
    expect(hitLabel(3, 0)).toBe('1 of 3');
    expect(hitLabel(3, 2)).toBe('3 of 3');
    expect(hitLabel(0, 0)).toBe('No matches');
  });

  it('steps to the next and the previous match, going round at the ends', () => {
    expect(stepHit(0, 3, 1)).toBe(1);
    expect(stepHit(2, 3, 1)).toBe(0);
    expect(stepHit(0, 3, -1)).toBe(2);
    expect(stepHit(0, 0, 1)).toBe(0);
  });

  it('splits a line around its matches and marks the one the reader is on', () => {
    const hits = searchHits(lines, 'the model');
    expect(splitLine(lines[1].text, 1, hits, 0)).toEqual([
      { text: 'Here is the loop. ', hit: false, current: false },
      { text: 'The model', hit: true, current: true },
      { text: ' proposes an action. The harness runs it.', hit: false, current: false },
    ]);
    expect(splitLine(lines[2].text, 2, hits, 0).find((part) => part.hit)).toEqual({ text: 'the model', hit: true, current: false });
    expect(splitLine(lines[0].text, 0, hits, 0)).toEqual([{ text: 'Thanks for coming.', hit: false, current: false }]);
  });
});

describe('following the video', () => {
  const lines = transcriptLines(RAW);
  const chapters = [
    { t_start: 42, title: 'The loop', summary: null },
    { t_start: 134, title: 'Tools and permissions', summary: null },
    { t_start: 545, title: 'Evals', summary: null },
  ];

  it('finds the line a chapter starts at', () => {
    expect(chapterLine(lines, 42)).toBe(1);
    expect(chapterLine(lines, 130)).toBe(2);
    expect(chapterLine(lines, 0)).toBe(0);
    // A chapter after the last line shows the last line.
    expect(chapterLine(lines, 800)).toBe(4);
    expect(chapterLine([], 42)).toBe(-1);
  });

  it('finds the line being spoken', () => {
    expect(activeLine(lines, 0)).toBe(0);
    expect(activeLine(lines, 41.9)).toBe(0);
    expect(activeLine(lines, 150)).toBe(2);
    expect(activeLine(lines, 9000)).toBe(4);
    expect(activeLine([], 3)).toBe(-1);
  });

  it('finds the chapter being played', () => {
    expect(activeChapter(chapters, 10)).toBe(-1);
    expect(activeChapter(chapters, 42)).toBe(0);
    expect(activeChapter(chapters, 300)).toBe(1);
    expect(activeChapter(chapters, 600)).toBe(2);
  });
});
