// The deck view (PRD 7.4): lecture slides a page at a time, the strip of thumbnails that jumps and
// scrubs between them, and the terms marked in each slide's note. Pure, so it is tested without a
// phone; the functions the strip calls while a finger is on it also run on the UI thread.
import { shortDate } from '@scribe/shared/dates';

const clamp = (value: number, low: number, high: number): number => {
  'worklet';
  return Math.max(low, Math.min(high, value));
};

// ---------------------------------------------------------------- the pager

/** The pager's pages: the Summary, one for every slide, then the footer (Related and Areas). */
export const pagerLength = (count: number): number => count + 2;

/**
 * The page the pager is on, from how far it has scrolled: 0 is the Summary, 1 to `count` the
 * slides, `count + 1` the footer. It changes halfway between two pages and stays inside the deck
 * while the pager bounces at an end.
 */
export function pageAt(offset: number, pageHeight: number, count: number): number {
  if (!(pageHeight > 0)) return 0;
  return clamp(Math.round(offset / pageHeight), 0, count + 1);
}

/** The slide the strip and the count show for a page: none (0) on the Summary, the last one on the footer. */
export const shownSlide = (page: number, count: number): number => clamp(page, 0, count);

/** "8 of 60". Null on the Summary, which is not a slide. */
export function countLabel(page: number, count: number): string | null {
  const slide = shownSlide(page, count);
  return slide > 0 ? `${slide} of ${count}` : null;
}

/** "60 slides · saved Dec 14", under the title on the Summary. */
export function deckSubLine(count: number, capturedAt: string, timeZone: string): string {
  return `${count} ${count === 1 ? 'slide' : 'slides'} · saved ${shortDate(new Date(capturedAt), timeZone)}`;
}

/**
 * Whether a jump glides. Only to the page next door: a jump further lands at once, so the pages
 * between are never drawn. With Reduce Motion nothing glides.
 */
export const jumpAnimates = (from: number, to: number, reduceMotion: boolean): boolean => !reduceMotion && Math.abs(to - from) === 1;

// ---------------------------------------------------------------- the strip

/** The strip on the board: 56 pt of glass holding 46 by 30 thumbnails, 4 pt apart, 8 pt in from each end. */
export const STRIP = { height: 56, thumb: 46, thumbHeight: 30, gap: 4, pad: 8 } as const;
/** A touch on the strip that moves this far is a scrub, as on the board; one that does not is a tap on the thumbnail under it. */
export const SCRUB_AFTER = 6;
/** A finger that lifts slower than this, in points a second, leaves the strip where it is. */
const COAST_FROM = 300;
/** The fastest the strip coasts: about fifty slides a second, which the pager can still follow. */
const COAST_LIMIT = 2400;

/** One strip: how wide it is on this screen and how many slides it holds. */
export type Strip = { width: number; count: number };
export const stripOf = (width: number, count: number): Strip => ({ width, count });

/** From one thumbnail to the next: 50 pt. Dragging the strip that far moves one slide. */
const PITCH = STRIP.thumb + STRIP.gap;

/** Where thumbnail `n` (from 1) starts, measured from the start of the strip's content. */
export function thumbX(n: number): number {
  'worklet';
  return STRIP.pad + (n - 1) * PITCH;
}

export function stripContentWidth(strip: Strip): number {
  'worklet';
  return strip.count > 0 ? STRIP.pad * 2 + strip.count * STRIP.thumb + (strip.count - 1) * STRIP.gap : 0;
}

/** How far the strip can scroll: 0 when every thumbnail fits. */
export function stripMaxOffset(strip: Strip): number {
  'worklet';
  return Math.max(0, stripContentWidth(strip) - strip.width);
}

// The strip is a filmstrip. One number says where it is: its travel, the distance from the first
// slide in points, 50 for every slide. A drag moves the travel with the finger, a coast carries it
// on, and both the slide that is open and how far the strip has scrolled are read from it.

/** How far along the strip slide `n` (from 1) is. */
export function stripTravel(n: number): number {
  'worklet';
  return (Math.max(1, n) - 1) * PITCH;
}

/** The travel of the last slide. */
export function maxTravel(strip: Strip): number {
  'worklet';
  return stripTravel(strip.count);
}

/**
 * The travel while a finger drags the strip: it started at `start` and has moved `dx` since it
 * touched down. Dragging to the left goes on to later slides. It stops at the first and last slide.
 */
export function travelFromDrag(start: number, dx: number, strip: Strip): number {
  'worklet';
  return clamp(start - dx, 0, maxTravel(strip));
}

/** The slide a travel is on: the nearest one, between the first and the last. */
export function slideAt(travel: number, strip: Strip): number {
  'worklet';
  return clamp(Math.round(travel / PITCH) + 1, 1, Math.max(1, strip.count));
}

/** Where the strip comes to rest after a drag or a coast: on a whole slide. */
export function snapTravel(travel: number, strip: Strip): number {
  'worklet';
  return stripTravel(slideAt(travel, strip));
}

/**
 * How far the strip is scrolled for a travel: the slide it is on sits in the middle. It stops at
 * its ends, so the first and last few thumbnails stay against the edge instead of leaving the
 * strip half empty; there the slide still changes while the strip stays still.
 */
export function offsetAt(travel: number, strip: Strip): number {
  'worklet';
  return clamp(travel + STRIP.pad + STRIP.thumb / 2 - strip.width / 2, 0, stripMaxOffset(strip));
}

/** How far the strip is scrolled, in whole points, with slide `n` open. The Summary (0) rests on the first thumbnail. */
export function centredOffset(n: number, strip: Strip): number {
  'worklet';
  return Math.round(offsetAt(stripTravel(clamp(n, 1, Math.max(1, strip.count))), strip));
}

/**
 * The speed the strip coasts at when the finger lifts moving at `fingerVelocity` (points a second,
 * to the right positive): the way the finger was going, so a flick to the left runs on to later
 * slides. 0 when the finger had all but stopped, and always with Reduce Motion.
 */
export function coastVelocity(fingerVelocity: number, reduceMotion: boolean): number {
  'worklet';
  if (reduceMotion || Math.abs(fingerVelocity) < COAST_FROM) return 0;
  return clamp(-fingerVelocity, -COAST_LIMIT, COAST_LIMIT);
}

/** How many thumbnails are mounted on each side of the current one: the strip shows about seven, and a coast runs a little ahead of what React has mounted. */
export const STRIP_REACH = 14;

/** The thumbnails worth mounting: the current one and `radius` on each side. */
export function stripWindow(page: number, count: number, radius = STRIP_REACH): { from: number; to: number } {
  const centre = clamp(page, 1, Math.max(1, count));
  return { from: Math.max(1, centre - radius), to: Math.min(count, centre + radius) };
}

/** The preview while scrubbing, as on the board: 168 pt wide, 196 pt up from the foot, above the count. */
export const BUBBLE = { width: 168, bottom: 196 } as const;

/** Where the preview starts: it stays in one place, in the middle over the strip (112 on the board's 393 pt). */
export const bubbleLeft = (screenWidth: number): number => Math.floor((screenWidth - BUBBLE.width) / 2);

// ---------------------------------------------------------------- a note's terms

export type NoteRun = { text: string; bold: boolean };

const isWordCharacter = (character: string | undefined): boolean => character !== undefined && (character.toLowerCase() !== character.toUpperCase() || (character >= '0' && character <= '9'));
const literal = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where a term first appears: as a word of its own when it does, else inside a longer word ("niche" in "niches"). */
function firstUse(note: string, term: string): number {
  const pattern = new RegExp(literal(term), 'gi');
  let inside = -1;
  for (let match = pattern.exec(note); match; match = pattern.exec(note)) {
    const end = match.index + match[0].length;
    if (!isWordCharacter(note[match.index - 1]) && !isWordCharacter(note[end])) return match.index;
    if (inside < 0) inside = match.index;
    // An empty match would never move on.
    if (match[0].length === 0) pattern.lastIndex += 1;
  }
  return inside;
}

/**
 * A slide's note cut into plain and bold runs: each term the slide defines is bold where the note
 * first uses it, as on the board, whatever its capitals. Of two terms that overlap, the longer is
 * marked and the shorter is left alone; a term the note does not use changes nothing. The runs
 * joined together are the note, and none is empty.
 */
export function noteRuns(note: string, terms: readonly string[] | null | undefined): NoteRun[] {
  if (!note) return [];
  const wanted = [...new Map((terms ?? []).map((term) => term.trim()).filter(Boolean).map((term) => [term.toLowerCase(), term])).values()].sort((a, b) => b.length - a.length);
  const marks: { start: number; end: number }[] = [];
  for (const term of wanted) {
    const start = firstUse(note, term);
    const end = start + term.length;
    if (start < 0 || marks.some((mark) => start < mark.end && end > mark.start)) continue;
    marks.push({ start, end });
  }
  marks.sort((a, b) => a.start - b.start);

  const runs: NoteRun[] = [];
  let at = 0;
  for (const mark of marks) {
    if (mark.start > at) runs.push({ text: note.slice(at, mark.start), bold: false });
    runs.push({ text: note.slice(mark.start, mark.end), bold: true });
    at = mark.end;
  }
  if (at < note.length) runs.push({ text: note.slice(at), bold: false });
  return runs;
}

// ---------------------------------------------------------------- pictures

/**
 * The slides whose full picture is asked for while `page` is open: that slide and `reach` on each
 * side, so the next swipe finds its picture ready and sixty pages are not signed at once. From the
 * Summary that is the first slide; from the footer, the last.
 */
export function picturesToSign(page: number, count: number, reach = 1): number[] {
  const from = Math.max(1, page - reach);
  const to = Math.min(count, page + reach);
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
}

/** Thumbnails get their links this many at a time, in one request. */
export const THUMB_CHUNK = 20;

/** The chunks of thumbnails that the mounted part of the strip touches, as slide numbers. */
export function thumbChunks(shown: { from: number; to: number }, count: number, size = THUMB_CHUNK): { from: number; to: number }[] {
  const chunks: { from: number; to: number }[] = [];
  if (count < 1 || shown.to < shown.from) return chunks;
  for (let chunk = Math.floor((Math.max(1, shown.from) - 1) / size); chunk * size < Math.min(count, shown.to); chunk += 1) {
    chunks.push({ from: chunk * size + 1, to: Math.min(count, (chunk + 1) * size) });
  }
  return chunks;
}

// ---------------------------------------------------------------- a slide's shape

/** The board draws a slide 16 by 10; a page whose size was not kept is given that shape. */
const BOARD_RATIO = 1.6;

/** A slide's width over its height, from the size kept with it, so its place is laid out before its picture arrives. */
export function slideRatio(page: { width?: number | null; height?: number | null }): number {
  return page.width && page.height && page.width > 0 && page.height > 0 ? page.width / page.height : BOARD_RATIO;
}

/** The largest box of that shape inside the room there is, in whole points. A wide slide fills the width; an upright page is made narrower. */
export function fitBox(ratio: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  if (!(ratio > 0) || maxWidth <= 0 || maxHeight <= 0) return { width: 0, height: 0 };
  const height = maxWidth / ratio;
  return height <= maxHeight ? { width: Math.round(maxWidth), height: Math.round(height) } : { width: Math.round(maxHeight * ratio), height: Math.round(maxHeight) };
}

/** A slide this much wider than it is tall is turned on its side when it fills the screen. */
const TURN_RATIO = 1.2;

/**
 * A slide full screen. A wide slide is turned on its side, as on the board, so it runs the length
 * of the phone (620 pt on the 852 pt frame) and is read with the phone held sideways; an upright
 * page stays as it is. `clear` is the room kept at the top and the bottom, for the close button.
 * The size is the slide's own, before it is turned.
 */
export function fullBox(ratio: number, screenWidth: number, screenHeight: number, clear: number): { width: number; height: number; turned: boolean } {
  const long = screenHeight - clear * 2;
  const turned = ratio >= TURN_RATIO && screenHeight > screenWidth;
  return turned ? { ...fitBox(ratio, long, screenWidth), turned } : { ...fitBox(ratio, screenWidth, long), turned };
}
