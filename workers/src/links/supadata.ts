// Supadata (PRD 3.6): transcripts and details of videos on YouTube, TikTok and Instagram, the
// text of pages that a plain fetch cannot read, and a description of what a short video shows.
//
// Only the link itself is sent. The key travels in a header and never appears in an error or
// a log line: errors carry the HTTP status and Supadata's own error code, nothing else.
import type { Segment } from '@scribe/shared/links';

import { PermanentError } from '../pipeline/types';

export const SUPADATA_URL = 'https://api.supadata.ai/v1';
export const LINK_LIMIT = 'Scribe has read as many links as it can this month.';
/** The free plan allows one request a second. */
const MIN_GAP_MS = 1100;
const RATE_LIMIT_TRIES = 4;

export class SupadataError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
  ) {
    super(`Supadata answered ${status}${code ? ` (${code})` : ''}`);
    this.name = 'SupadataError';
  }
}

export type VideoDetails = { title: string | null; description: string | null; author: string | null; duration_seconds: number | null; thumbnail_url: string | null; credits: number };
export type TranscriptAnswer = { status: 'done'; segments: Segment[] | null; credits: number } | { status: 'waiting'; job_id: string; credits: number };
export type PageText = { title: string | null; description: string | null; text: string; credits: number };

export type Supadata = {
  /** Null when Supadata does not know the link. */
  metadata(url: string): Promise<VideoDetails | null>;
  /** `native` takes only captions that exist; `auto` has the audio transcribed when there are none (2 credits a minute). */
  transcript(url: string, mode: 'native' | 'auto'): Promise<TranscriptAnswer>;
  transcriptJob(jobId: string): Promise<{ status: 'done'; segments: Segment[] | null } | { status: 'waiting' }>;
  scrape(url: string): Promise<PageText | null>;
  /** Starts a description of what the video shows (5 credits a minute). Always answers with a job. */
  extract(url: string): Promise<{ job_id: string; credits: number }>;
  extractJob(jobId: string): Promise<{ status: 'done'; text: string | null } | { status: 'waiting' }>;
};

export const EXTRACT_PROMPT =
  'Describe what this video shows, in order, for someone who cannot watch it: every place, shop, dish, product, exercise or step it names or shows, and all text that appears on screen, exactly as written. Plain facts only.';
const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    description: { type: 'string', description: 'What the video shows, in order.' },
    on_screen_text: { type: 'array', items: { type: 'string' }, description: 'Text that appears on screen, in order, exactly as written.' },
    places: { type: 'array', items: { type: 'string' }, description: 'Named places, shops or venues, each with its neighborhood or city when shown.' },
  },
  required: ['description'],
};

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function segments(content: unknown): Segment[] | null {
  if (!Array.isArray(content)) return null;
  const out: Segment[] = [];
  for (const entry of content) {
    if (!isRecord(entry) || !text(entry.text)) continue;
    out.push({ t: Math.max(0, Math.floor((Number(entry.offset) || 0) / 1000)), text: text(entry.text)!.replace(/\s+/g, ' ') });
  }
  return out.length > 0 ? out : null;
}

/** An analysis result as lines: the description, then each other field as "Name: a; b". */
function flatten(data: unknown): string | null {
  if (typeof data === 'string') return text(data);
  if (!isRecord(data)) return null;
  const leaf = (value: unknown): string => (isRecord(value) ? Object.values(value).map(leaf).filter(Boolean).join(', ') : Array.isArray(value) ? value.map(leaf).filter(Boolean).join('; ') : value === null || value === undefined ? '' : String(value).trim());
  const lines: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    const body = leaf(value);
    if (!body) continue;
    const name = key.replace(/_/g, ' ');
    lines.push(key === 'description' ? body : `${name.charAt(0).toUpperCase()}${name.slice(1)}: ${body}`);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

/** A client whose key is fetched on first use, so saves that are not links never ask for it. */
export function lazySupadata(load: () => Promise<Supadata>): Supadata {
  return {
    metadata: async (url) => (await load()).metadata(url),
    transcript: async (url, mode) => (await load()).transcript(url, mode),
    transcriptJob: async (jobId) => (await load()).transcriptJob(jobId),
    scrape: async (url) => (await load()).scrape(url),
    extract: async (url) => (await load()).extract(url),
    extractJob: async (jobId) => (await load()).extractJob(jobId),
  };
}

export function createSupadata(deps: { apiKey: string; fetch: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => number }): Supadata {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? (() => Date.now());
  let last: number | null = null;

  /** One call. Returns the status and the parsed body; throws for anything the caller cannot use. */
  async function call(path: string, init: { method?: string; body?: unknown; query?: Record<string, string>; accept?: number[] } = {}): Promise<{ status: number; body: Record<string, unknown>; credits: number }> {
    const url = new URL(`${SUPADATA_URL}${path}`);
    for (const [name, value] of Object.entries(init.query ?? {})) url.searchParams.set(name, value);
    for (let attempt = 1; ; attempt++) {
      const gap = last === null ? 0 : MIN_GAP_MS - (now() - last);
      if (gap > 0) await sleep(gap);
      last = now();
      const response = await deps.fetch(url, {
        method: init.method ?? 'GET',
        headers: { 'x-api-key': deps.apiKey, Accept: 'application/json', ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
      let body: Record<string, unknown> = {};
      try {
        const parsed: unknown = await response.json();
        if (isRecord(parsed)) body = parsed;
      } catch {
        // An empty or non-JSON body: the status says enough.
      }
      const credits = Number(response.headers.get('x-billable-requests')) || 0;
      if (response.ok || (init.accept ?? []).includes(response.status)) return { status: response.status, body, credits };
      const code = text(body.error);
      // Out of credits for the month: trying again cannot help, and the person should know why.
      if (response.status === 402 || (response.status === 429 && body.upgradeUrl)) throw new PermanentError(LINK_LIMIT);
      // Asked to slow down: wait and try again, a few times.
      if (response.status === 429 && attempt < RATE_LIMIT_TRIES) {
        await sleep(MIN_GAP_MS * attempt);
        continue;
      }
      throw new SupadataError(response.status, code);
    }
  }

  return {
    async metadata(url) {
      const answer = await call('/metadata', { query: { url }, accept: [400, 404] });
      if (answer.status !== 200) return null;
      const { body } = answer;
      const author = isRecord(body.author) ? body.author : {};
      const media = isRecord(body.media) ? body.media : {};
      const duration = Number(media.duration);
      return {
        title: text(body.title),
        description: text(body.description),
        // A channel is known by its name, an account by its handle.
        author: body.platform === 'youtube' ? (text(author.displayName) ?? text(author.username)) : (text(author.username) ?? text(author.displayName)),
        duration_seconds: Number.isFinite(duration) && duration > 0 ? Math.round(duration) : null,
        thumbnail_url: text(media.thumbnailUrl),
        credits: answer.credits,
      };
    },

    async transcript(url, mode) {
      const answer = await call('/transcript', { query: { url, text: 'false', mode }, accept: [206, 404] });
      if (answer.status === 202) {
        const jobId = text(answer.body.jobId);
        if (!jobId) throw new SupadataError(202, 'no job id');
        return { status: 'waiting', job_id: jobId, credits: answer.credits };
      }
      if (answer.status !== 200) return { status: 'done', segments: null, credits: answer.credits };
      return { status: 'done', segments: segments(answer.body.content), credits: answer.credits };
    },

    async transcriptJob(jobId) {
      const answer = await call(`/transcript/${encodeURIComponent(jobId)}`, { accept: [404] });
      // 404: the result expired (they are kept for an hour) or the job never existed.
      if (answer.status !== 200) return { status: 'done', segments: null };
      const status = answer.body.status;
      if (status === 'completed') return { status: 'done', segments: segments(answer.body.content) };
      if (status === 'failed') return { status: 'done', segments: null };
      return { status: 'waiting' };
    },

    async scrape(url) {
      const answer = await call('/web/scrape', { query: { url, noLinks: 'true' }, accept: [400, 404, 502] });
      const content = answer.status === 200 ? text(answer.body.content) : null;
      if (!content) return null;
      return { title: text(answer.body.name), description: text(answer.body.description), text: content, credits: answer.credits };
    },

    async extract(url) {
      const answer = await call('/extract', { method: 'POST', body: { url, prompt: EXTRACT_PROMPT, schema: EXTRACT_SCHEMA } });
      const jobId = text(answer.body.jobId);
      if (!jobId) throw new SupadataError(answer.status, 'no job id');
      return { job_id: jobId, credits: answer.credits };
    },

    async extractJob(jobId) {
      const answer = await call(`/extract/${encodeURIComponent(jobId)}`, { accept: [404] });
      if (answer.status !== 200) return { status: 'done', text: null };
      const status = answer.body.status;
      if (status === 'completed') return { status: 'done', text: flatten(answer.body.data) };
      if (status === 'failed') return { status: 'done', text: null };
      return { status: 'waiting' };
    },
  };
}
