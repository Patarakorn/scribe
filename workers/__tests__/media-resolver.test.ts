// The link reader: which service reads which kind of link, and what it does when there is
// little to read (PRD 3.6, 10.3).
import { parseLink, type Segment } from '@scribe/shared/links';
import { describe, expect, it, vi } from 'vitest';

import { createMediaResolver, groupSegments, LINK_SLOW, LINK_UNREADABLE, MAX_POLLS } from '../src/links/media-resolver';
import { BlockedLinkError, type GuardedResponse } from '../src/links/ssrf';
import type { Supadata } from '../src/links/supadata';
import { PermanentError } from '../src/pipeline/types';

const YOUTUBE = parseLink('https://www.youtube.com/watch?v=ev4lsABC123')!;
const REEL = parseLink('https://www.instagram.com/reel/C8onigiri/')!;
const PAGE = parseLink('https://learninglab.example/spaced-repetition')!;
const CHAT = parseLink('https://chatgpt.com/share/6761-abcd')!;
const talk: Segment[] = Array.from({ length: 60 }, (_, index) => ({ t: index * 14, text: `Sentence ${index} of the talk about the loop around the model.` }));
const html = (body: string, head = '<title>Spaced repetition, explained</title><meta property="og:image" content="/cover.jpg"><meta name="author" content="Learning Lab">') =>
  `<!doctype html><html><head>${head}</head><body><nav>Home · About</nav><article><h1>Spaced repetition, explained</h1>${body}</article><footer>© Learning Lab</footer></body></html>`;
const paragraphs = Array.from({ length: 5 }, (_, index) => `<p>Paragraph ${index}. Most students study by rereading, which feels productive because the page looks familiar, but familiar is not the same as remembered.</p>`).join('');
const response = (body: string, contentType = 'text/html; charset=utf-8', url = PAGE.url): GuardedResponse => ({ url, status: 200, contentType, body: new TextEncoder().encode(body) });

function setup(over: Partial<Supadata> = {}, page: (url: string) => Promise<GuardedResponse> = async () => response(html(paragraphs))) {
  const supadata: Supadata = {
    metadata: vi.fn(async () => ({ title: 'What an agent harness actually does', description: null, author: 'Agent Lab', duration_seconds: 848, thumbnail_url: 'https://i.ytimg.example/t.jpg', credits: 1 })),
    transcript: vi.fn(async () => ({ status: 'done' as const, segments: talk, credits: 1 })),
    transcriptJob: vi.fn(async () => ({ status: 'done' as const, segments: talk })),
    scrape: vi.fn(async () => ({ title: 'Scraped title', description: null, text: 'Scraped words. '.repeat(60), credits: 1 })),
    extract: vi.fn(async () => ({ job_id: 'ex-1', credits: 5 })),
    extractJob: vi.fn(async () => ({ status: 'done' as const, text: 'A hand shapes rice at a counter. On screen: Onigiri Tomo, Asakusa.' })),
    ...over,
  };
  const guardedFetch = vi.fn(page);
  return { resolver: createMediaResolver({ supadata, guardedFetch }), supadata, guardedFetch };
}
const short = { title: null, description: 'Onigiri made to order.', author: 'asakusa.bites', duration_seconds: 34, thumbnail_url: null, credits: 1 };

describe('videos', () => {
  it('reads a video from its details and its transcript', async () => {
    const t = setup();
    const step = await t.resolver.read(YOUTUBE);
    expect(step.status).toBe('done');
    expect(step.media).toMatchObject({ title: 'What an agent harness actually does', author: 'Agent Lab', duration_seconds: 848, thumbnail_url: 'https://i.ytimg.example/t.jpg', basis: 'transcript', text: null, credits: 2 });
    expect(step.media.segments!.length).toBeGreaterThan(5);
    expect(t.supadata.transcript).toHaveBeenCalledWith(YOUTUBE.url, 'auto');
    expect(t.guardedFetch).not.toHaveBeenCalled();
    expect(t.supadata.extract).not.toHaveBeenCalled();
  });

  it('only takes existing captions for a long video, so one link cannot spend the month’s credits', async () => {
    const t = setup({ metadata: vi.fn(async () => ({ title: 'A three-hour stream', description: 'Chapters in the description. '.repeat(10), author: 'Agent Lab', duration_seconds: 3 * 3600, thumbnail_url: null, credits: 1 })), transcript: vi.fn(async () => ({ status: 'done' as const, segments: null, credits: 0 })) });
    const step = await t.resolver.read(YOUTUBE);
    expect(t.supadata.transcript).toHaveBeenCalledWith(YOUTUBE.url, 'native');
    expect(step).toMatchObject({ status: 'done', media: { basis: 'caption', segments: null } });
  });

  it('waits for a transcript that is still being made, then finishes with it', async () => {
    const t = setup({ transcript: vi.fn(async () => ({ status: 'waiting' as const, job_id: 'job-9', credits: 28 })), transcriptJob: vi.fn().mockResolvedValueOnce({ status: 'waiting' }).mockResolvedValueOnce({ status: 'done', segments: talk }) });
    const first = await t.resolver.read(YOUTUBE);
    expect(first).toMatchObject({ status: 'waiting', pending: { kind: 'transcript', job_id: 'job-9', polls: 0 }, media: { title: 'What an agent harness actually does', segments: null, credits: 29 } });
    if (first.status !== 'waiting') throw new Error('expected to wait');
    expect(first.pending.wait_seconds).toBeGreaterThan(0);

    const second = await t.resolver.resume(YOUTUBE, first.pending, first.media);
    expect(second).toMatchObject({ status: 'waiting', pending: { kind: 'transcript', job_id: 'job-9', polls: 1 }, media: { credits: 0 } });
    if (second.status !== 'waiting') throw new Error('expected to wait');
    const third = await t.resolver.resume(YOUTUBE, second.pending, second.media);
    expect(third).toMatchObject({ status: 'done', media: { title: 'What an agent harness actually does', author: 'Agent Lab', basis: 'transcript', credits: 0 } });
    expect(third.media.segments!.length).toBeGreaterThan(5);
    expect(t.supadata.metadata).toHaveBeenCalledTimes(1);
  });

  it('stops waiting in the end', async () => {
    const t = setup({ transcriptJob: vi.fn(async () => ({ status: 'waiting' as const })) });
    const media = { title: 'T', author: null, description: null, duration_seconds: 900, thumbnail_url: null, segments: null, text: null, basis: 'caption' as const, credits: 0 };
    const error = await t.resolver.resume(YOUTUBE, { kind: 'transcript', job_id: 'job-9', polls: MAX_POLLS, wait_seconds: 30 }, media).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PermanentError);
    expect((error as Error).message).toBe(LINK_SLOW);
  });

  it('asks what a short video shows when little is said in it', async () => {
    const t = setup({ metadata: vi.fn(async () => short), transcript: vi.fn(async () => ({ status: 'done' as const, segments: [{ t: 0, text: 'So good.' }], credits: 2 })) });
    const first = await t.resolver.read(REEL);
    expect(first).toMatchObject({ status: 'waiting', pending: { kind: 'extract', job_id: 'ex-1' }, media: { description: 'Onigiri made to order.', segments: [{ t: 0, text: 'So good.' }], credits: 8 } });
    if (first.status !== 'waiting') throw new Error('expected to wait');
    const done = await t.resolver.resume(REEL, first.pending, first.media);
    expect(done).toMatchObject({ status: 'done', media: { basis: 'analysis', text: 'A hand shapes rice at a counter. On screen: Onigiri Tomo, Asakusa.', segments: [{ t: 0, text: 'So good.' }] } });
  });

  it('does not pay for that when the video says enough, or is long', async () => {
    const chatty = setup({ metadata: vi.fn(async () => short), transcript: vi.fn(async () => ({ status: 'done' as const, segments: talk.slice(0, 8), credits: 2 })) });
    expect((await chatty.resolver.read(REEL)).status).toBe('done');
    expect(chatty.supadata.extract).not.toHaveBeenCalled();
    const long = setup({ metadata: vi.fn(async () => ({ ...short, duration_seconds: 600 })), transcript: vi.fn(async () => ({ status: 'done' as const, segments: null, credits: 0 })) });
    expect(await long.resolver.read(REEL)).toMatchObject({ status: 'done', media: { basis: 'caption' } });
    expect(long.supadata.extract).not.toHaveBeenCalled();
  });

  it('falls back to the caption when the analysis comes back empty, and fails only with nothing at all', async () => {
    const t = setup({ metadata: vi.fn(async () => short), transcript: vi.fn(async () => ({ status: 'done' as const, segments: null, credits: 0 })), extractJob: vi.fn(async () => ({ status: 'done' as const, text: null })) });
    const first = await t.resolver.read(REEL);
    if (first.status !== 'waiting') throw new Error('expected to wait');
    expect(await t.resolver.resume(REEL, first.pending, first.media)).toMatchObject({ status: 'done', media: { basis: 'caption', text: null } });

    const silent = setup({ metadata: vi.fn(async () => null), transcript: vi.fn(async () => ({ status: 'done' as const, segments: null, credits: 0 })) });
    const error = await silent.resolver.read(YOUTUBE).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PermanentError);
    expect((error as Error).message).toBe(LINK_UNREADABLE);
  });
});

describe('groupSegments', () => {
  it('joins caption fragments into lines a person can read, each starting where its first words start', () => {
    const raw: Segment[] = [
      { t: 0, text: 'thanks for coming' }, { t: 2, text: 'I want to talk about' }, { t: 4, text: 'the part of an agent that nobody demos.' },
      { t: 18, text: 'When people say the agent' }, { t: 20, text: 'did something clever,' }, { t: 22, text: 'they usually mean the model.' },
    ];
    expect(groupSegments(raw)).toEqual([
      { t: 0, text: 'thanks for coming I want to talk about the part of an agent that nobody demos.' },
      { t: 18, text: 'When people say the agent did something clever, they usually mean the model.' },
    ]);
  });

  it('breaks a run with no sentence ends by time, and drops music and noise marks', () => {
    const raw: Segment[] = Array.from({ length: 40 }, (_, index) => ({ t: index * 3, text: index === 5 ? '[Music]' : 'and then we keep going without a stop' }));
    const lines = groupSegments(raw);
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((line) => line.text.length <= 420 && !line.text.includes('[Music]'))).toBe(true);
    expect(lines.map((line) => line.t)).toEqual([...lines.map((line) => line.t)].sort((a, b) => a - b));
  });
});

describe('web pages', () => {
  it('reads a page itself, through the guard, keeping the article and dropping the chrome', async () => {
    const t = setup();
    const step = await t.resolver.read(PAGE);
    expect(step.status).toBe('done');
    expect(step.media).toMatchObject({ title: 'Spaced repetition, explained', author: 'Learning Lab', basis: 'page', segments: null, duration_seconds: null, thumbnail_url: 'https://learninglab.example/cover.jpg', credits: 0 });
    expect(step.media.text).toContain('Paragraph 4.');
    expect(step.media.text).not.toContain('Home · About');
    expect(step.media.text!.split('\n\n').length).toBeGreaterThanOrEqual(5);
    expect(t.guardedFetch).toHaveBeenCalledWith(PAGE.url, expect.anything());
    expect(t.supadata.scrape).not.toHaveBeenCalled();
    expect(t.supadata.metadata).not.toHaveBeenCalled();
  });

  it('asks the page reader when the page has almost nothing in it (it is drawn by a script)', async () => {
    const t = setup({}, async () => response(html('<div id="root"></div>')));
    const step = await t.resolver.read(PAGE);
    expect(step.media).toMatchObject({ title: 'Scraped title', basis: 'page', credits: 1 });
    expect(step.media.text).toContain('Scraped words.');
  });

  it('never reaches a private address, by itself or through the page reader', async () => {
    const t = setup({}, async () => {
      throw new BlockedLinkError('private address');
    });
    const error = await t.resolver.read(parseLink('https://intranet.example/wiki')!).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(PermanentError);
    expect((error as Error).message).toBe(LINK_UNREADABLE);
    expect(t.supadata.scrape).not.toHaveBeenCalled();
  });

  it('cannot read what is not a page, or a page that is not there', async () => {
    const pdf = setup({ scrape: vi.fn(async () => null) }, async () => response('%PDF-1.7', 'application/pdf'));
    await expect(pdf.resolver.read(PAGE)).rejects.toThrow(LINK_UNREADABLE);
    const gone = setup({ scrape: vi.fn(async () => null) }, async () => ({ ...response('gone'), status: 404 }));
    await expect(gone.resolver.read(PAGE)).rejects.toThrow(LINK_UNREADABLE);
  });

  it('reads a shared AI chat as its turns', async () => {
    const t = setup({ scrape: vi.fn(async () => ({ title: 'Permissions', description: null, text: '##### You said:\n\nShould tool permissions live in the prompt?\n\n###### ChatGPT said:\n\nBoth, and they do different jobs.\n\n##### You said:\n\nA default?\n\n###### ChatGPT said:\n\nThree tiers.', credits: 1 })) });
    const step = await t.resolver.read(CHAT);
    expect(step.media.text).toBe('You: Should tool permissions live in the prompt?\n\nChatGPT: Both, and they do different jobs.\n\nYou: A default?\n\nChatGPT: Three tiers.');
    expect(t.guardedFetch).not.toHaveBeenCalled();
    const none = setup({ scrape: vi.fn(async () => null) });
    await expect(none.resolver.read(CHAT)).rejects.toThrow('Couldn’t read this chat link. Paste the conversation instead.');
  });
});

describe('pictures', () => {
  it('fetches a thumbnail through the guard and only keeps an image', async () => {
    const jpeg = setup({}, async () => ({ url: 'https://cdn.example/t.jpg', status: 200, contentType: 'image/jpeg', body: new Uint8Array([255, 216, 255]) }));
    expect(await jpeg.resolver.picture('https://cdn.example/t.jpg')).toEqual({ bytes: new Uint8Array([255, 216, 255]), contentType: 'image/jpeg' });
    const page = setup();
    expect(await page.resolver.picture('https://cdn.example/t.jpg')).toBeNull();
    const blocked = setup({}, async () => {
      throw new BlockedLinkError('private address');
    });
    expect(await blocked.resolver.picture('http://169.254.169.254/t.jpg')).toBeNull();
  });
});
