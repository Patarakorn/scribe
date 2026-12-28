import { describe, expect, it } from 'vitest';

import { chunkTranscript } from '../src/chunk';
import { fakeTriageRaw, fakeUnderstandRaw } from '../src/fake-ai';
import { fakeLink } from '../src/fake-links';
import { linkRawText, parseLink, parseTimedText } from '../src/links';
import { normalizeTriage } from '../src/triage';
import { normalizeUnderstand, TranscriptData } from '../src/understand';

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const areas = [
  { id: id(1), name: 'School', emoji: '🎓' },
  { id: id(2), name: 'Sports', emoji: '🏀' },
  { id: id(3), name: 'Fun', emoji: '🎈' },
  { id: id(4), name: 'Travel', emoji: '✈️' },
  { id: id(5), name: 'Career', emoji: '💼' },
  { id: id(6), name: 'Building', emoji: '🛠️' },
];
const today = '2026-12-27';
const YOUTUBE = 'https://www.youtube.com/watch?v=t00lperm123';
const REEL = 'https://www.instagram.com/reel/C8onigiri/';
const TIKTOK = 'https://www.tiktok.com/@mobility.min/video/7391';
const PAGE = 'https://learninglab.example/spaced-repetition';

const understand = (url: string) => {
  const link = parseLink(url)!;
  const media = fakeLink(url);
  const rawText = linkRawText(media);
  const raw = fakeUnderstandRaw({ type: link.type, rawText, width: null, height: null, areas, today });
  return { media, rawText, result: normalizeUnderstand(raw, { type: link.type, areas, goals: [], turns: [], timed: parseTimedText(rawText).length > 0 })! };
};

// The stand-in for Supadata and the page reader: one fixed answer per kind of link, used by local runs and screen tests.
describe('stand-in links', () => {
  it('reads a YouTube link as the 14-minute agent harness talk', () => {
    const { media, rawText, result } = understand(YOUTUBE);
    expect(media).toMatchObject({ title: 'What an agent harness actually does', author: 'Agent Lab', duration_seconds: 848, basis: 'transcript' });
    expect(media.segments!.length).toBeGreaterThanOrEqual(14);
    expect(parseTimedText(rawText)).toEqual(media.segments);
    expect(result.view).toBe('transcript');
    const data = TranscriptData.parse(result.view_data);
    expect(data.chapters.map((chapter) => [chapter.t_start, chapter.title])).toEqual([
      [42, 'The loop'],
      [134, 'Tools and permissions'],
      [330, 'Context management'],
      [545, 'Evals'],
      [740, 'Questions'],
    ]);
    expect(data.summary).toHaveLength(3);
    expect(data.key_points).toHaveLength(3);
    expect(result.title).toBe('What an agent harness actually does');
    expect(result.area_ids).toEqual([id(6)]);
    expect(result.article!.blocks.filter((entry) => entry.type === 'ts')).toHaveLength(4);
    expect(result.article!.marks[1]).toEqual({ time: 134, label: 'Tools and permissions' });
    expect(chunkTranscript(media.segments!).every((chunk) => typeof chunk.t_start_seconds === 'number')).toBe(true);
  });

  it('reads an Instagram reel as six places in Tokyo, each with its moment', () => {
    const { media, result } = understand(REEL);
    expect(media).toMatchObject({ author: 'tokyo.eats', duration_seconds: 34 });
    expect(result.view).toBe('map');
    expect(result.places).toHaveLength(6);
    expect(result.places[0]).toMatchObject({ name: 'Sushi Nami', neighborhood: 'Yurakucho, under the tracks', t_seconds: 8 });
    expect(result.places.every((place) => place.note)).toBe(true);
    expect(result.area_ids).toEqual([id(4)]);
    expect(result.article!.blocks.filter((entry) => entry.type === 'place')).toHaveLength(6);
  });

  it('reads a TikTok as a short article with timestamped notes', () => {
    const { media, result } = understand(TIKTOK);
    expect(media).toMatchObject({ author: '@mobility.min', basis: 'transcript' });
    expect(result.view).toBe('article');
    expect(result.area_ids).toEqual([id(2)]);
    expect(result.article!.marks.length).toBeGreaterThanOrEqual(3);
  });

  it('reads a web page as an article', () => {
    const { media, result } = understand(PAGE);
    expect(media).toMatchObject({ title: 'Spaced repetition, explained', segments: null, basis: 'page' });
    expect(media.text!.length).toBeGreaterThan(400);
    expect(result.view).toBe('article');
    expect(result.area_ids).toEqual([id(1)]);
    expect(result.article!.blocks.length).toBeGreaterThanOrEqual(3);
    expect(result.article!.marks).toEqual([]);
  });

  it('reads a shared AI chat as its turns', () => {
    const media = fakeLink('https://chatgpt.com/share/6761-abcd');
    expect(media.basis).toBe('page');
    expect(media.text).toMatch(/^You: /);
    expect(media.text).toContain('ChatGPT: ');
  });

  it('cannot read a link whose address says so, so the failed row can be walked', () => {
    expect(() => fakeLink('https://unreadable.example/page')).toThrow('Couldn’t read this link.');
  });

  it('files a link by where it came from, with a second Area to offer in the share card', () => {
    const picked = (url: string) => normalizeTriage(fakeTriageRaw({ type: parseLink(url)!.type, url, areas, today }), areas)!;
    expect(picked(REEL).areas).toEqual([{ area_id: id(4), confidence: 0.86 }, { area_id: id(3), confidence: 0.41 }]);
    expect(picked(TIKTOK).areas.map((entry) => entry.area_id)).toEqual([id(2), id(3)]);
    expect(picked(YOUTUBE).areas.map((entry) => entry.area_id)).toEqual([id(6), id(1)]);
    expect(picked(PAGE).areas.map((entry) => entry.area_id)).toEqual([id(1), id(5)]);
    expect(picked(YOUTUBE).kind).toBe('video');
    // With none of those Areas, it proposes the first.
    expect(normalizeTriage(fakeTriageRaw({ type: 'reel', url: REEL, areas: [], today }), [])!.new_area).toEqual({ name: 'Travel', emoji: '✈️' });
  });
});
