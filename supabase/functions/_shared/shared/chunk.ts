// GENERATED from packages/shared/src/chunk.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// Splits text for search (PRD 10.3): about 400 tokens a chunk with 15% overlap, breaking at
// sentence ends. Tokens are estimated at four characters each, which is close enough for English.

export const CHUNK_CHARS = 1600;
export const OVERLAP_CHARS = Math.round(CHUNK_CHARS * 0.15);

export type Chunk = { ord: number; content: string; /** Where this part starts in a video or recording. Absent for text. */ t_start_seconds?: number | null };
type Unit = { text: string; gap: string };

function units(text: string): Unit[] {
  const parts = text.split(/(\n+|(?<=[.!?。！？])\s+)/);
  const list: Unit[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const body = parts[i];
    const gap = (parts[i + 1] ?? '').includes('\n') ? '\n' : ' ';
    if (!body.trim()) continue;
    // A run with no sentence end (a long token list, a wall of text) is cut by length.
    for (let start = 0; start < body.length; start += CHUNK_CHARS) {
      list.push({ text: body.slice(start, start + CHUNK_CHARS), gap: start + CHUNK_CHARS >= body.length ? gap : '' });
    }
  }
  return list;
}

const join = (list: Unit[]) => list.map((unit, index) => (index === list.length - 1 ? unit.text : unit.text + unit.gap)).join('').trim();
const size = (list: Unit[]) => list.reduce((total, unit) => total + unit.text.length + unit.gap.length, 0);

export function chunkText(text: string): Chunk[] {
  const all = units(text.trim());
  if (all.length === 0) return [];
  const chunks: Chunk[] = [];
  let current: Unit[] = [];
  let fresh = 0; // units in `current` that are not overlap carried from the previous chunk

  const emit = () => {
    chunks.push({ ord: chunks.length, content: join(current) });
    const tail: Unit[] = [];
    for (let i = current.length - 1; i >= 0 && size(tail) + current[i].text.length <= OVERLAP_CHARS; i--) tail.unshift(current[i]);
    current = tail;
    fresh = 0;
  };

  for (const unit of all) {
    if (fresh > 0 && size(current) + unit.text.length > CHUNK_CHARS) emit();
    // Overlap is a nicety: drop it when the next unit would not fit beside it.
    if (fresh === 0 && size(current) + unit.text.length > CHUNK_CHARS) current = [];
    current.push(unit);
    fresh += 1;
  }
  if (fresh > 0) emit();
  return chunks;
}

/**
 * Splits a timed transcript for search. Lines are grouped up to the same size, but never
 * overlap: a search hit then points at one moment. `preamble` (title, caption) joins the first
 * chunk so the video is found by its name too.
 */
export function chunkTranscript(segments: readonly { t: number; text: string }[], preamble = ''): Chunk[] {
  const lines = segments.map((segment) => ({ t: segment.t, text: segment.text.replace(/\s+/g, ' ').trim() })).filter((segment) => segment.text);
  if (lines.length === 0) return [];
  const chunks: Chunk[] = [];
  let current: string[] = [];
  let start = lines[0].t;
  let length = 0;
  const emit = () => {
    const head = chunks.length === 0 && preamble.trim() ? `${preamble.trim()}\n` : '';
    chunks.push({ ord: chunks.length, content: head + current.join(' '), t_start_seconds: start });
    current = [];
    length = 0;
  };
  for (const line of lines) {
    // A line longer than a chunk (no pauses in the speech) is cut by length and keeps its time.
    for (let at = 0; at < line.text.length; at += CHUNK_CHARS) {
      const piece = line.text.slice(at, at + CHUNK_CHARS);
      if (current.length > 0 && length + piece.length + 1 > CHUNK_CHARS) emit();
      if (current.length === 0) start = line.t;
      current.push(piece);
      length += piece.length + 1;
    }
  }
  if (current.length > 0) emit();
  return chunks;
}
