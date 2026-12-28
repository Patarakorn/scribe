// The Supadata client: transcripts, metadata, page text and video analysis (PRD 3.6).
import { describe, expect, it, vi } from 'vitest';

import { createSupadata, LINK_LIMIT, SupadataError } from '../src/links/supadata';
import { PermanentError } from '../src/pipeline/types';

const KEY = 'sd_test_key_0123456789abcdef';
const VIDEO = 'https://www.youtube.com/watch?v=ev4lsABC123';
type Answer = { status?: number; body?: unknown; credits?: string };

function client(answers: Answer[] | ((url: URL, init: RequestInit) => Answer)) {
  const queue = Array.isArray(answers) ? [...answers] : null;
  const fetchImpl = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const answer = queue ? queue.shift() ?? { status: 500, body: { error: 'internal-error' } } : (answers as (url: URL, init: RequestInit) => Answer)(url, init);
    return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'content-type': 'application/json', ...(answer.credits ? { 'x-billable-requests': answer.credits } : {}) } });
  });
  const sleep = vi.fn(async () => {});
  return { supadata: createSupadata({ apiKey: KEY, fetch: fetchImpl as unknown as typeof fetch, sleep }), fetchImpl, sleep };
}
const called = (c: ReturnType<typeof client>, index = 0) => ({ url: new URL(String(c.fetchImpl.mock.calls[index][0])), init: c.fetchImpl.mock.calls[index][1] as RequestInit });

describe('transcript', () => {
  it('asks for timed lines and answers in seconds', async () => {
    const c = client([{ body: { lang: 'en', availableLangs: ['en'], content: [{ text: 'Thanks for coming.', offset: 0, duration: 4200, lang: 'en' }, { text: 'Here is the loop.', offset: 42_480, duration: 3000, lang: 'en' }] }, credits: '1' }]);
    const answer = await c.supadata.transcript(VIDEO, 'auto');
    expect(answer).toEqual({ status: 'done', segments: [{ t: 0, text: 'Thanks for coming.' }, { t: 42, text: 'Here is the loop.' }], credits: 1 });
    const { url, init } = called(c);
    expect(url.origin + url.pathname).toBe('https://api.supadata.ai/v1/transcript');
    expect(Object.fromEntries(url.searchParams)).toEqual({ url: VIDEO, text: 'false', mode: 'auto' });
    expect(new Headers(init.headers).get('x-api-key')).toBe(KEY);
    expect(init.method ?? 'GET').toBe('GET');
  });

  it('hands back a job to wait for when the transcript is still being made', async () => {
    const c = client([{ status: 202, body: { jobId: 'job-123' }, credits: '28' }]);
    expect(await c.supadata.transcript(VIDEO, 'auto')).toEqual({ status: 'waiting', job_id: 'job-123', credits: 28 });
  });

  it('says so when a video has no transcript', async () => {
    const c = client([{ status: 206, body: { error: 'transcript-unavailable', message: 'No transcript' } }, { body: { content: [], lang: 'en' }, credits: '2' }]);
    expect(await c.supadata.transcript(VIDEO, 'native')).toEqual({ status: 'done', segments: null, credits: 0 });
    // Nothing was said in it: the same as no transcript.
    expect(await c.supadata.transcript(VIDEO, 'auto')).toEqual({ status: 'done', segments: null, credits: 2 });
  });

  it('reads a finished, unfinished and failed job', async () => {
    const c = client([
      { body: { status: 'queued' } },
      { body: { status: 'active' } },
      { body: { status: 'completed', content: [{ text: 'Hello.', offset: 1500, duration: 900, lang: 'en' }], lang: 'en' } },
      { body: { status: 'failed', error: { error: 'transcript-unavailable', message: 'nothing' } } },
      { status: 404, body: { error: 'not-found', message: 'expired' } },
    ]);
    expect(await c.supadata.transcriptJob('job-123')).toEqual({ status: 'waiting' });
    expect(await c.supadata.transcriptJob('job-123')).toEqual({ status: 'waiting' });
    expect(await c.supadata.transcriptJob('job-123')).toEqual({ status: 'done', segments: [{ t: 1, text: 'Hello.' }] });
    expect(await c.supadata.transcriptJob('job-123')).toEqual({ status: 'done', segments: null });
    expect(await c.supadata.transcriptJob('job-123')).toEqual({ status: 'done', segments: null });
    expect(called(c).url.pathname).toBe('/v1/transcript/job-123');
  });
});

describe('metadata, page text and video analysis', () => {
  it('reads what a video is', async () => {
    const c = client([{ body: { platform: 'instagram', type: 'video', id: 'C8', url: 'x', title: null, description: ' Onigiri made to order. ', author: { username: 'asakusa.bites', displayName: 'Asakusa Bites' }, media: { type: 'video', duration: 34.4, thumbnailUrl: 'https://cdn.example/t.jpg' } }, credits: '1' }]);
    expect(await c.supadata.metadata('https://www.instagram.com/reel/C8onigiri/')).toEqual({ title: null, description: 'Onigiri made to order.', author: 'asakusa.bites', duration_seconds: 34, thumbnail_url: 'https://cdn.example/t.jpg', credits: 1 });
    expect(called(c).url.pathname).toBe('/v1/metadata');
  });

  it('prefers a channel’s name on YouTube and tolerates missing parts', async () => {
    const c = client([{ body: { platform: 'youtube', type: 'video', id: 'x', title: 'What an agent harness actually does', author: { username: 'agentlab', displayName: 'Agent Lab' }, media: { type: 'video', duration: 848 } } }, { status: 404, body: { error: 'not-found' } }]);
    expect(await c.supadata.metadata(VIDEO)).toMatchObject({ title: 'What an agent harness actually does', author: 'Agent Lab', duration_seconds: 848, thumbnail_url: null, credits: 0 });
    expect(await c.supadata.metadata(VIDEO)).toBeNull();
  });

  it('reads a page as text', async () => {
    const c = client([{ body: { url: 'https://learninglab.example/a', content: '# Spaced repetition\n\nMost students study by **rereading**. See [the guide](https://x.example).', name: 'Spaced repetition, explained', description: 'A short guide.', countCharacters: 80, urls: [] }, credits: '1' }]);
    expect(await c.supadata.scrape('https://learninglab.example/a')).toEqual({ title: 'Spaced repetition, explained', description: 'A short guide.', text: '# Spaced repetition\n\nMost students study by **rereading**. See [the guide](https://x.example).', credits: 1 });
    expect(Object.fromEntries(called(c).url.searchParams)).toEqual({ url: 'https://learninglab.example/a', noLinks: 'true' });
  });

  it('starts a video analysis and reads its result as plain lines', async () => {
    const c = client([
      { status: 202, body: { jobId: 'ex-1' }, credits: '5' },
      { body: { status: 'active' } },
      { body: { status: 'completed', data: { description: 'A hand shapes rice at a counter.', on_screen_text: ['Onigiri Tomo', 'Asakusa'], places: [{ name: 'Onigiri Tomo', where: 'Asakusa' }] } } },
      { body: { status: 'failed', error: { error: 'internal-error' } } },
    ]);
    expect(await c.supadata.extract('https://www.instagram.com/reel/C8onigiri/')).toEqual({ job_id: 'ex-1', credits: 5 });
    const { url, init } = called(c);
    expect([url.pathname, init.method]).toEqual(['/v1/extract', 'POST']);
    const sent = JSON.parse(String(init.body));
    expect(sent.url).toBe('https://www.instagram.com/reel/C8onigiri/');
    expect(typeof sent.prompt).toBe('string');
    expect(await c.supadata.extractJob('ex-1')).toEqual({ status: 'waiting' });
    const done = await c.supadata.extractJob('ex-1');
    expect(done).toEqual({ status: 'done', text: 'A hand shapes rice at a counter.\nOn screen text: Onigiri Tomo; Asakusa\nPlaces: Onigiri Tomo, Asakusa' });
    expect(await c.supadata.extractJob('ex-1')).toEqual({ status: 'done', text: null });
  });
});

describe('errors', () => {
  it('waits and tries again when asked to slow down', async () => {
    const c = client([{ status: 429, body: { error: 'limit-exceeded', message: 'Rate limit' } }, { body: { content: [{ text: 'Hi.', offset: 0, duration: 1, lang: 'en' }] }, credits: '1' }]);
    expect(await c.supadata.transcript(VIDEO, 'auto')).toMatchObject({ status: 'done', segments: [{ t: 0, text: 'Hi.' }] });
    expect(c.sleep).toHaveBeenCalled();
    expect(c.fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('tells the person when the month’s credits are spent', async () => {
    for (const answer of [{ status: 429, body: { error: 'limit-exceeded', upgradeUrl: 'https://supadata.ai/upgrade' } }, { status: 402, body: { error: 'upgrade-required' } }, { status: 402, body: { error: 'payment-failed' } }]) {
      const c = client([answer]);
      const error = await c.supadata.transcript(VIDEO, 'auto').catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(PermanentError);
      expect((error as Error).message).toBe(LINK_LIMIT);
      expect(c.fetchImpl).toHaveBeenCalledTimes(1);
    }
  });

  it('gives up on a rate limit that does not lift', async () => {
    const c = client(() => ({ status: 429, body: { error: 'limit-exceeded' } }));
    await expect(c.supadata.metadata(VIDEO)).rejects.toBeInstanceOf(SupadataError);
    expect(c.fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('reports a refused key or a server fault without the key in the message', async () => {
    for (const status of [401, 403, 500, 502]) {
      const c = client([{ status, body: { error: status === 401 ? 'unauthorized' : 'internal-error', message: `details mentioning ${KEY}` } }, { status, body: {} }, { status, body: {} }, { status, body: {} }]);
      const error = (await c.supadata.transcript(VIDEO, 'auto').catch((reason: unknown) => reason)) as SupadataError;
      expect(error).toBeInstanceOf(SupadataError);
      expect(error).not.toBeInstanceOf(PermanentError);
      expect(error.status).toBe(status);
      expect(error.message).not.toContain(KEY);
    }
  });

  it('leaves a gap between calls, for a plan that allows one a second', async () => {
    const c = client(() => ({ body: { status: 'queued' } }));
    await c.supadata.transcriptJob('a');
    await c.supadata.transcriptJob('a');
    expect(c.sleep).toHaveBeenCalledTimes(1);
  });
});
