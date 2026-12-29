// The rules behind the Profile's own picture (M10), kept apart from the calls that store it.

/** The picture is a square this many pixels wide: sharp at 60 pt on any iPhone, and small to send. */
export const AVATAR_EDGE = 512;

/** Where a person's picture is kept: their own folder of the private `derived` bucket. */
export function avatarPath(userId: string, id: string): string {
  return `${userId}/avatar/${id}.jpg`;
}

/** The middle square of a picture, and the size it is saved at (never made larger than it is). */
export function avatarCrop(width: number, height: number): { crop: { originX: number; originY: number; width: number; height: number }; size: { width: number; height: number } } {
  const side = Math.max(1, Math.floor(Math.min(width, height)));
  const edge = Math.min(side, AVATAR_EDGE);
  return {
    crop: { originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side },
    size: { width: edge, height: edge },
  };
}
