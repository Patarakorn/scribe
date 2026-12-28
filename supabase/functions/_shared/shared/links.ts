// GENERATED from packages/shared/src/links.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Links: what a pasted or shared address is, what to call it, and the text read from it.
// Shared by the app (the paste step, the players), the capture function (which type a link
// becomes) and the workers (what was read from the link).
import { shortDate } from './dates.ts';

export const LINK_TYPES = ['reel', 'video', 'article', 'chat'] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export const LINK_PLATFORMS = ['youtube', 'instagram', 'tiktok', 'chatgpt', 'claude', 'gemini', 'web'] as const;
export type LinkPlatform = (typeof LINK_PLATFORMS)[number];
export const MAX_URL_CHARS = 2048;

export type Link = {
  /** The address as stored: https or http, no fragment, no tracking parameters. */
  url: string;
  /** The host without "www." or "m.". */
  host: string;
  platform: LinkPlatform;
  type: LinkType;
  /** The platform's own id for the video, when the address carries it. */
  videoId: string | null;
};

const TRACKING = /^(utm_[a-z_]+|fbclid|gclid|igsh|igshid|si|feature|is_from_webapp|sender_device|_r|_t|share_id|mc_cid|mc_eid|ref_src)$/i;
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/i;
const SHARED_CHAT: { host: RegExp; path: RegExp; platform: LinkPlatform }[] = [
  { host: /^(chatgpt\.com|chat\.openai\.com)$/, path: /^\/share\//, platform: 'chatgpt' },
  { host: /^claude\.ai$/, path: /^\/share\//, platform: 'claude' },
  { host: /^(gemini\.google\.com|g\.co)$/, path: /^\/(share|gemini\/share)\//, platform: 'gemini' },
];

function youtubeId(host: string, path: string, query: URLSearchParams): string | null {
  const id = host === 'youtu.be' ? path.split('/')[1] : path === '/watch' ? query.get('v') : path.match(/^\/(?:shorts|live|embed|v)\/([^/?]+)/)?.[1];
  return id && /^[A-Za-z0-9_-]{6,20}$/.test(id) ? id : null;
}

/** Reads one web address. Null for anything that is not a link to a public web page. */
export function parseLink(text: string): Link | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed) || trimmed.length > MAX_URL_CHARS) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || !HOST.test(parsed.hostname)) return null;
  parsed.hash = '';
  // The video's own parameters stay; the ones that only say who shared it go.
  for (const key of [...parsed.searchParams.keys()]) if (TRACKING.test(key)) parsed.searchParams.delete(key);
  const host = parsed.hostname.toLowerCase().replace(/^(www|m|mobile)\./, '');
  const path = parsed.pathname;
  const url = parsed.toString().replace(/\?$/, '');
  if (url.length > MAX_URL_CHARS) return null;

  if (/^(youtube\.com|youtu\.be|youtube-nocookie\.com|music\.youtube\.com)$/.test(host)) {
    return { url, host: host === 'youtu.be' ? host : 'youtube.com', platform: 'youtube', type: 'video', videoId: youtubeId(host, path, parsed.searchParams) };
  }
  if (/^(instagram\.com|instagr\.am)$/.test(host)) {
    return { url, host: 'instagram.com', platform: 'instagram', type: 'reel', videoId: path.match(/^\/(?:[^/]+\/)?(?:reels?|p|tv)\/([A-Za-z0-9_-]+)/)?.[1] ?? null };
  }
  if (/(^|\.)tiktok\.com$/.test(host)) {
    return { url, host: 'tiktok.com', platform: 'tiktok', type: 'video', videoId: path.match(/\/video\/(\d+)/)?.[1] ?? null };
  }
  const chat = SHARED_CHAT.find((entry) => entry.host.test(host) && entry.path.test(path));
  if (chat) return { url, host, platform: chat.platform, type: 'chat', videoId: null };
  return { url, host, platform: 'web', type: 'article', videoId: null };
}

/** The first web link inside a longer text, such as what another app shares ("Look at this https://…"). */
export function findLink(text: string): Link | null {
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const link = parseLink(match[0].replace(/[),.;!?]+$/, ''));
    if (link) return link;
  }
  return null;
}

/** An address as a person reads it: no scheme, no "www.", cut with an ellipsis. */
export function linkLabel(url: string, max = 44): string {
  const bare = url.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '');
  return bare.length <= max ? bare : `${bare.slice(0, max - 1)}…`;
}

const PLATFORM_NAMES: Record<LinkPlatform, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', web: 'the web' };
export const platformName = (platform: LinkPlatform): string => PLATFORM_NAMES[platform];
export const isLinkPlatform = (value: unknown): value is LinkPlatform => typeof value === 'string' && (LINK_PLATFORMS as readonly string[]).includes(value);

/** How the page was written, when not from the words spoken in it. */
export type LinkBasis = 'transcript' | 'caption' | 'analysis' | 'page';

export type LinkSource = { type: string; platform: string | null; author: string | null; capturedAt: string; timeZone: string; basis?: LinkBasis };

/** "From an Instagram reel by @tokyo.eats, saved Dec 12". */
export function linkSourceLine(source: LinkSource): string {
  const what =
    source.type === 'chat'
      ? 'an AI chat'
      : source.platform === 'instagram'
        ? 'an Instagram reel'
        : source.platform === 'tiktok'
          ? 'a TikTok'
          : source.platform === 'youtube'
            ? 'a YouTube video'
            : source.type === 'article'
              ? 'a web page'
              : 'a video';
  const author = source.author?.trim();
  const handle = author && source.platform !== 'youtube' && source.type !== 'article' && !author.startsWith('@') && !/\s/.test(author) ? `@${author}` : author;
  const by = handle && source.type !== 'chat' ? ` by ${handle}` : '';
  const basis = source.basis === 'caption' ? ', written from its caption' : source.basis === 'analysis' ? ', written from what it shows' : '';
  return `From ${what}${by}${basis}, saved ${shortDate(new Date(source.capturedAt), source.timeZone)}`;
}

/** "2:14" or "1:02:03" as seconds; also finds the time inside "At 3:02". */
export function clockSeconds(text: string): number | null {
  const match = text.match(/(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)(?!\d)/);
  if (!match) return null;
  return Number(match[1] ?? 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** Seconds as "2:14", or "1:02:03" from an hour on. */
export function clockLabel(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** One line of a transcript: when it starts, in seconds, and what is said. */
export type Segment = { t: number; text: string };

/** A transcript as stored in `items.raw_text`: one "[m:ss] words" line per moment. */
export function formatTimedText(segments: readonly Segment[]): string {
  return segments
    .filter((segment) => segment.text.trim())
    .map((segment) => `[${clockLabel(segment.t)}] ${segment.text.replace(/\s+/g, ' ').trim()}`)
    .join('\n');
}

const TIMED_LINE = /^\[((?:\d{1,2}:)?\d{1,2}:[0-5]\d)\]\s*(.*)$/;

/** Reads the timed lines back. Lines before the first time (title, caption) are left out; a line without a time continues the one above. */
export function parseTimedText(text: string): Segment[] {
  const segments: Segment[] = [];
  for (const line of text.split('\n')) {
    const match = line.match(TIMED_LINE);
    if (match) segments.push({ t: clockSeconds(match[1]) ?? 0, text: match[2].trim() });
    else if (segments.length > 0 && line.trim()) segments[segments.length - 1].text = `${segments[segments.length - 1].text} ${line.trim()}`.trim();
  }
  return segments.filter((segment) => segment.text);
}

/** What was read from a link, whatever read it (Supadata, the page reader, the stand-in). */
export type ResolvedLink = {
  title: string | null;
  author: string | null;
  /** The caption of a reel, or a page's own description. */
  description: string | null;
  duration_seconds: number | null;
  thumbnail_url: string | null;
  /** The words spoken, with times. Null when there are none. */
  segments: Segment[] | null;
  /** The page's text, or a description of what a video shows. */
  text: string | null;
  basis: LinkBasis;
  /** What the reading cost, in the reader's own credits. */
  credits: number;
};

export const TRANSCRIPT_HEADING = 'Transcript:';
/** Heads a description of what a video shows, when little is said in it. */
export const SHOWN_HEADING = 'Shown in the video:';
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** The text the pipeline keeps for a link: what it is, then the page's words or the timed transcript. */
export function linkRawText(media: ResolvedLink): string {
  const head = [media.title ? `Title: ${oneLine(media.title)}` : '', media.author ? `By: ${oneLine(media.author)}` : '', media.description ? `Caption: ${oneLine(media.description)}` : ''].filter(Boolean);
  const parts = [head.join('\n')];
  if (media.text?.trim()) parts.push(media.basis === 'analysis' ? `${SHOWN_HEADING}\n${media.text.trim()}` : media.text.trim());
  if (media.segments?.length) parts.push(`${TRANSCRIPT_HEADING}\n${formatTimedText(media.segments)}`);
  return parts.filter(Boolean).join('\n\n');
}

/** Reads the stored text back into its parts: the inverse of `linkRawText`. */
export function readLinkRawText(rawText: string): Pick<ResolvedLink, 'title' | 'author' | 'description' | 'text' | 'segments' | 'basis'> {
  const preamble = linkPreamble(rawText);
  const lines = preamble.split('\n');
  const head: Record<string, string> = {};
  let at = 0;
  for (; at < lines.length; at++) {
    const match = lines[at].match(/^(Title|By|Caption): (.*)$/);
    if (!match || head[match[1]] !== undefined) break;
    head[match[1]] = match[2].trim();
  }
  let text = lines.slice(at).join('\n').trim();
  const shown = text.startsWith(`${SHOWN_HEADING}\n`);
  if (shown) text = text.slice(SHOWN_HEADING.length).trim();
  const segments = parseTimedText(rawText.slice(preamble.length));
  return {
    title: head.Title || null,
    author: head.By || null,
    description: head.Caption || null,
    text: text || null,
    segments: segments.length > 0 ? segments : null,
    basis: shown ? 'analysis' : segments.length > 0 ? 'transcript' : text ? 'page' : 'caption',
  };
}

/** The lines of the stored text that come before the transcript. */
export function linkPreamble(rawText: string): string {
  const at = rawText.indexOf(`${TRANSCRIPT_HEADING}\n`);
  return (at < 0 ? rawText : rawText.slice(0, at)).trim();
}
