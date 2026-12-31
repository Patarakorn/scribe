// GENERATED from packages/shared/src/jpeg.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// What a JPEG is, as far as its first bytes say (M15). The share card sends its thumbnail inside
// the request and puts its picture at an address the server signed, both without a session, so
// the server and the worker look at the bytes themselves before they keep or read them.
// No decoding: only the markers every JPEG starts with.

/** The three bytes every JPEG file begins with. */
export function startsLikeJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

/**
 * The width and height a JPEG declares, read from its frame header. Null when the bytes are not
 * a JPEG, stop before the frame header, or declare a picture with no size.
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (!startsLikeJpeg(bytes)) return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    // Fill bytes before a marker, and the markers that carry nothing.
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }
    // The picture's data or its end, with no frame header before it.
    if (marker === 0xda || marker === 0xd9) return null;
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    if (length < 2) return null;
    // A frame header (SOF0 to SOF15), which is not one of the three tables that share its range.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > bytes.length) return null;
      const height = (bytes[at + 5] << 8) | bytes[at + 6];
      const width = (bytes[at + 7] << 8) | bytes[at + 8];
      return width > 0 && height > 0 ? { width, height } : null;
    }
    at += 2 + length;
  }
  return null;
}

/** The two bytes every JPEG file ends with. One with anything after them, or cut short, does not. */
export function endsLikeJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
}

/**
 * A whole JPEG no larger than `maxSide` pixels on either side: what a thumbnail is. It begins and
 * ends as a JPEG does and declares a size within the bound. The picture itself is not decoded.
 */
export function smallJpeg(bytes: Uint8Array, maxSide: number): boolean {
  const size = jpegSize(bytes);
  return size !== null && size.width <= maxSide && size.height <= maxSide && endsLikeJpeg(bytes);
}
