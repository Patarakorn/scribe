// The link reader (PRD 3.6, 10.3). One interface, `MediaResolver`, with two makers:
//
//   createMediaResolver  the real one: videos and reels through Supadata (details, transcript,
//                        and for a short clip where little is said, a description of what it
//                        shows); web pages through our own guarded fetch and Readability, and
//                        through Supadata's page reader when the page is drawn by a script.
//   createFakeResolver   the stand-in for local runs and tests (packages/shared/src/fake-links.ts).
//
// A read can take minutes (a transcript being made). The resolver never waits itself: it answers
// `waiting` with the job's id, and the pipeline calls `resume` after a durable timer.
import { fakeLink } from '@scribe/shared/fake-links';
import type { Link, ResolvedLink, Segment } from '@scribe/shared/links';
import { Readability } from '@mozilla/readability';
import { parseHTML } from 'linkedom';

import { type LinkPending, type LinkStep, type MediaResolver, PermanentError } from '../pipeline/types';
import { BlockedLinkError, type GuardedFetch } from './ssrf';
import type { Supadata } from './supadata';

export const LINK_UNREADABLE = 'Couldn’t read this link.';
export const CHAT_LINK_UNREADABLE = 'Couldn’t read this chat link. Paste the conversation instead.';
export const LINK_SLOW = 'This link is taking too long to read. Try again in a while.';
/** How many times a running job is asked about. With the waits below that is under nine minutes. */
export const MAX_POLLS = 20;
/** Past this length only captions that already exist are taken: transcribing audio costs credits by the minute. */
const TRANSCRIBE_UP_TO_SECONDS = 20 * 60;
/** A clip this short with fewer words than this is described from what it shows. */
const SHORT_CLIP_SECONDS = 180;
const THIN_WORDS = 40;
/** A page with less text than this was probably drawn by a script. */
const THIN_PAGE_CHARS = 400;
const MAX_PAGE_CHARS = 100_000;
const PICTURE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const waitSeconds = (polls: number) => Math.min(30, 5 * (polls + 1));
const words = (text: string | null | undefined) => (text?.trim() ? text.trim().split(/\s+/).length : 0);
const clean = (text: string | null | undefined) => {
  const value = text?.replace(/\s+/g, ' ').trim();
  return value ? value : null;
};

// ------------------------------------------------------------------ transcripts

const NOISE = /\[(?:music|applause|laughter|laughs|silence|inaudible|foreign|cheering|background noise)[^\]]*\]|♪+/gi;
const ENDS_SENTENCE = /[.!?…。！？]["')\]]?$/;
const LINE_CHARS = 400;
const LINE_SECONDS = 30;
const SENTENCE_CHARS = 60;

/**
 * Captions arrive as fragments a few words long. This joins them into lines a person can read:
 * a line ends at the end of a sentence once it has some length, and otherwise by time or size.
 * Each line keeps the time its first words are said.
 */
export function groupSegments(raw: readonly Segment[]): Segment[] {
  const lines: Segment[] = [];
  let current: string[] = [];
  let start = 0;
  let length = 0;
  const emit = () => {
    if (current.length > 0) lines.push({ t: start, text: current.join(' ') });
    current = [];
    length = 0;
  };
  for (const segment of raw) {
    const text = segment.text.replace(NOISE, ' ').replace(/^\s*(?:>>+|-)\s*/, '').replace(/\s+/g, ' ').trim();
    if (!text || /^[[(][^\])]*[\])]$/.test(text)) continue;
    if (current.length > 0 && (length + text.length + 1 > LINE_CHARS || segment.t - start >= LINE_SECONDS)) emit();
    if (current.length === 0) start = Math.max(0, Math.floor(segment.t));
    current.push(text);
    length += text.length + 1;
    if (ENDS_SENTENCE.test(text) && length >= SENTENCE_CHARS) emit();
  }
  emit();
  return lines;
}

// ------------------------------------------------------------------ pages

type Page = { title: string | null; author: string | null; thumbnail_url: string | null; text: string };

function decode(body: Uint8Array, contentType: string | null): string {
  const label = contentType?.match(/charset=["']?([\w-]+)/i)?.[1];
  try {
    return new TextDecoder(label ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder().decode(body);
  }
}

/** The article in a page: its words as paragraphs, without the menus, footers and scripts around them. */
export function readPage(html: string, pageUrl: string): Page {
  const { document } = parseHTML(html);
  const meta = (...names: string[]) => {
    for (const name of names) {
      const content = clean(document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content'));
      if (content) return content;
    }
    return null;
  };
  const picture = meta('og:image', 'og:image:url', 'twitter:image');
  let thumbnail: string | null = null;
  try {
    const resolved = picture ? new URL(picture, pageUrl) : null;
    thumbnail = resolved && /^https?:$/.test(resolved.protocol) ? resolved.href : null;
  } catch {
    thumbnail = null;
  }
  const head = { title: meta('og:title') ?? clean(document.querySelector('title')?.textContent), author: meta('author', 'article:author', 'og:site_name') };

  // Readability changes the document it is given, so everything above is read first.
  // The workers are built without the browser's types, so the document's type is taken from Readability itself.
  const article = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0], { charThreshold: 200 }).parse();
  const paragraphs: string[] = [];
  if (article?.content) {
    const BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, td, figcaption';
    const body = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`).document;
    for (const element of body.querySelectorAll(BLOCKS)) {
      // The innermost block holds the words: a list item's paragraph, not the item around it.
      if (element.querySelector(BLOCKS)) continue;
      const text = clean(element.textContent);
      if (text) paragraphs.push(text);
    }
    if (paragraphs.length === 0) for (const line of (article.textContent ?? '').split(/\n+/)) if (clean(line)) paragraphs.push(clean(line)!);
  }
  const title = clean(article?.title) ?? head.title;
  // The headline is kept once, as the title.
  if (paragraphs[0] && title && paragraphs[0] === title) paragraphs.shift();
  return { title, author: head.author ?? clean(article?.byline), thumbnail_url: thumbnail, text: paragraphs.join('\n\n').slice(0, MAX_PAGE_CHARS) };
}

const USER_LABEL = /^(you|user|human|me)(\s+said)?$/i;
const ASSISTANT_LABEL = /^(chatgpt|claude|gemini|copilot|grok|perplexity|assistant)(\s+said)?$/i;

/**
 * A shared AI chat as the page reader returns it ("##### You said:" over each message), written
 * the way a pasted chat is: "You: …" and "ChatGPT: …" with a blank line between turns. Null when
 * the page names no speakers.
 */
export function chatTurns(markdown: string): string | null {
  const turns: { name: string; lines: string[] }[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const label = line.replace(/^\s*#{1,6}\s*/, '').replace(/\*\*/g, '').replace(/:\s*$/, '').trim();
    if (USER_LABEL.test(label)) turns.push({ name: 'You', lines: [] });
    else if (ASSISTANT_LABEL.test(label)) turns.push({ name: label.replace(/\s+said$/i, ''), lines: [] });
    else if (turns.length > 0) turns[turns.length - 1].lines.push(line);
  }
  const written = turns.map((turn) => ({ name: turn.name, text: turn.lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() })).filter((turn) => turn.text);
  if (!written.some((turn) => turn.name === 'You') || written.length < 2) return null;
  return written.map((turn) => `${turn.name}: ${turn.text}`).join('\n\n');
}

// ------------------------------------------------------------------ the real resolver

export function createMediaResolver(deps: { supadata: Supadata; guardedFetch: GuardedFetch }): MediaResolver {
  const { supadata, guardedFetch } = deps;

  /** Whether a clip says too little for an article, so that what it shows is worth asking for. */
  const thin = (media: ResolvedLink) =>
    media.duration_seconds !== null && media.duration_seconds <= SHORT_CLIP_SECONDS && words(media.description) + (media.segments ?? []).reduce((total, segment) => total + words(segment.text), 0) < THIN_WORDS;

  /** Ends the read with what there is, or fails when there is nothing at all. */
  function done(media: ResolvedLink): LinkStep {
    const basis = media.text && media.basis === 'analysis' ? 'analysis' : media.segments?.length ? 'transcript' : 'caption';
    if (!media.title && !media.description && !media.segments?.length && !media.text) throw new PermanentError(LINK_UNREADABLE);
    return { status: 'done', media: { ...media, basis } };
  }

  /** With the words in hand: ask what a short, quiet clip shows, or finish. */
  async function afterTranscript(link: Link, media: ResolvedLink): Promise<LinkStep> {
    if (!thin(media)) return done(media);
    try {
      const job = await supadata.extract(link.url);
      return { status: 'waiting', media: { ...media, credits: media.credits + job.credits }, pending: { kind: 'extract', job_id: job.job_id, polls: 0, wait_seconds: waitSeconds(0) } };
    } catch {
      // The description is a bonus. Out of credits or an error there: the caption still makes a save.
      return done(media);
    }
  }

  async function readVideo(link: Link): Promise<LinkStep> {
    const details = await supadata.metadata(link.url);
    const duration = details?.duration_seconds ?? null;
    const answer = await supadata.transcript(link.url, duration !== null && duration <= TRANSCRIBE_UP_TO_SECONDS ? 'auto' : 'native');
    const media: ResolvedLink = {
      title: details?.title ?? null,
      author: details?.author ?? null,
      description: details?.description ?? null,
      duration_seconds: duration,
      thumbnail_url: details?.thumbnail_url ?? null,
      segments: null,
      text: null,
      basis: 'caption',
      credits: (details?.credits ?? 0) + answer.credits,
    };
    if (answer.status === 'waiting') return { status: 'waiting', media, pending: { kind: 'transcript', job_id: answer.job_id, polls: 0, wait_seconds: waitSeconds(0) } };
    const segments = answer.segments ? groupSegments(answer.segments) : [];
    return afterTranscript(link, { ...media, segments: segments.length > 0 ? segments : null });
  }

  async function ownRead(link: Link): Promise<Page | null> {
    let response;
    try {
      response = await guardedFetch(link.url, { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' });
    } catch (error) {
      // An address we must not reach is not handed to anyone else either.
      if (error instanceof BlockedLinkError && error.kind === 'address') throw new PermanentError(LINK_UNREADABLE);
      return null;
    }
    if (response.status !== 200 || !/^(text\/html|application\/xhtml\+xml)/i.test(response.contentType ?? '')) return null;
    try {
      return readPage(decode(response.body, response.contentType), response.url);
    } catch {
      return null;
    }
  }

  async function readWeb(link: Link): Promise<LinkStep> {
    const blank = { author: null, description: null, duration_seconds: null, thumbnail_url: null, segments: null, basis: 'page' as const };
    if (link.type === 'chat') {
      // Shared chats are drawn by a script: only the page reader sees the conversation.
      const scraped = await supadata.scrape(link.url);
      const text = scraped ? (chatTurns(scraped.text) ?? (scraped.text.length >= THIN_PAGE_CHARS ? scraped.text.slice(0, MAX_PAGE_CHARS) : null)) : null;
      if (!scraped || !text) throw new PermanentError(CHAT_LINK_UNREADABLE);
      return { status: 'done', media: { ...blank, title: scraped.title, text, credits: scraped.credits } };
    }
    const page = await ownRead(link);
    if (page && page.text.length >= THIN_PAGE_CHARS) return { status: 'done', media: { ...blank, title: page.title, author: page.author, thumbnail_url: page.thumbnail_url, text: page.text, credits: 0 } };
    const scraped = await supadata.scrape(link.url);
    if (scraped) return { status: 'done', media: { ...blank, title: scraped.title ?? page?.title ?? null, author: page?.author ?? null, thumbnail_url: page?.thumbnail_url ?? null, text: scraped.text.slice(0, MAX_PAGE_CHARS), credits: scraped.credits } };
    // A short page is still a page: a notice, a one-line post.
    if (page && page.text.length >= 80) return { status: 'done', media: { ...blank, title: page.title, author: page.author, thumbnail_url: page.thumbnail_url, text: page.text, credits: 0 } };
    throw new PermanentError(LINK_UNREADABLE);
  }

  return {
    read: (link) => (link.type === 'reel' || link.type === 'video' ? readVideo(link) : readWeb(link)),

    async resume(link, pending, known) {
      if (pending.polls >= MAX_POLLS) throw new PermanentError(LINK_SLOW);
      const again = (): LinkStep => ({ status: 'waiting', media: { ...known, credits: 0 }, pending: { ...pending, polls: pending.polls + 1, wait_seconds: waitSeconds(pending.polls + 1) } });
      if (pending.kind === 'transcript') {
        const answer = await supadata.transcriptJob(pending.job_id);
        if (answer.status === 'waiting') return again();
        const segments = answer.segments ? groupSegments(answer.segments) : [];
        return afterTranscript(link, { ...known, segments: segments.length > 0 ? segments : null, credits: 0 });
      }
      const answer = await supadata.extractJob(pending.job_id);
      if (answer.status === 'waiting') return again();
      return done({ ...known, text: answer.text, basis: answer.text ? 'analysis' : 'caption', credits: 0 });
    },

    async picture(url) {
      try {
        const response = await guardedFetch(url, { accept: 'image/jpeg,image/png,image/webp' });
        const contentType = response.contentType?.split(';')[0].trim().toLowerCase() ?? '';
        if (response.status !== 200 || !PICTURE_TYPES.includes(contentType) || response.body.length === 0) return null;
        return { bytes: response.body, contentType };
      } catch {
        return null;
      }
    },
  };
}

// ------------------------------------------------------------------ the stand-in

export type FakeResolverOptions = {
  /** A sample thumbnail for local runs, by platform ("youtube", "instagram", "web"…). */
  samplePicture?: (platform: string) => Promise<Uint8Array | null> | Uint8Array | null;
};

const FAKE_THUMBS = 'https://thumbs.scribe.example/';

export function createFakeResolver(options: FakeResolverOptions = {}): MediaResolver {
  const read = async (link: Link): Promise<LinkStep> => {
    let media: ResolvedLink;
    try {
      media = fakeLink(link.url);
    } catch {
      throw new PermanentError(link.type === 'chat' ? CHAT_LINK_UNREADABLE : LINK_UNREADABLE);
    }
    return { status: 'done', media: { ...media, thumbnail_url: options.samplePicture && link.type !== 'chat' ? `${FAKE_THUMBS}${link.platform}.jpg` : null } };
  };
  return {
    read,
    resume: (link: Link, _pending: LinkPending) => read(link),
    async picture(url) {
      if (!url.startsWith(FAKE_THUMBS)) return null;
      const bytes = await options.samplePicture?.(url.slice(FAKE_THUMBS.length).replace(/\.jpg$/, ''));
      return bytes ? { bytes, contentType: 'image/jpeg' } : null;
    },
  };
}
