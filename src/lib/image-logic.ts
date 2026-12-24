// Sizes for on-device image conversion (PRD 6.2): a JPEG original no longer than 2048 px, a 256 px
// thumbnail, and a small picture that travels with the capture request so triage can see it.

export const MAX_EDGE = 2048;
export const THUMB_EDGE = 256;
export const TRIAGE_EDGE = 640;

export type Size = { width: number; height: number };

/** The size that fits inside `edge` on the long side. Null when the picture already fits: it is never enlarged. */
export function fitWithin(width: number, height: number, edge: number): Size | null {
  if (!(width > 0) || !(height > 0)) return null;
  const long = Math.max(width, height);
  if (long <= edge) return null;
  const scale = edge / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export type ConversionPlan = { original: Size | null; thumb: Size | null; triage: Size | null };

/** Null for a picture means "keep the size it has". */
export function conversionPlan(width: number, height: number): ConversionPlan {
  return {
    original: fitWithin(width, height, MAX_EDGE),
    thumb: fitWithin(width, height, THUMB_EDGE),
    triage: fitWithin(width, height, TRIAGE_EDGE),
  };
}
