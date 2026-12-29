import { Directory, File, Paths } from 'expo-file-system';

// Where a capture's files live on the phone until the server has them. Thumbnails stay afterwards:
// they are small, and rows then never wait for the network to show their picture.

const captures = () => new Directory(Paths.document, 'captures');
const thumbs = () => new Directory(Paths.document, 'thumbs');

export function captureDir(id: string): Directory {
  const dir = new Directory(captures(), id);
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

export function thumbFile(id: string): File {
  thumbs().create({ intermediates: true, idempotent: true });
  return new File(thumbs(), `${id}.jpg`);
}

const known = new Set<string>();

/** The thumbnail kept on this phone for a save, if there is one. */
export function localThumb(id: string): string | null {
  if (known.has(id)) return new File(thumbs(), `${id}.jpg`).uri;
  try {
    const file = new File(thumbs(), `${id}.jpg`);
    if (!file.exists) return null;
    known.add(id);
    return file.uri;
  } catch {
    return null;
  }
}

/** Moves a file made in the cache to its place, replacing anything already there. */
export async function moveInto(fromUri: string, to: File): Promise<File> {
  if (to.exists) to.delete();
  await new File(fromUri).move(to);
  return to;
}

export async function copyInto(fromUri: string, to: File): Promise<File> {
  if (to.exists) to.delete();
  await new File(fromUri).copy(to);
  return to;
}

/** Removes a capture's working files once it has been sent, or was undone. The thumbnail is kept unless `all`. */
export function discardCapture(id: string, all = false) {
  try {
    const dir = new Directory(captures(), id);
    if (dir.exists) dir.delete();
    if (all) {
      known.delete(id);
      const thumb = new File(thumbs(), `${id}.jpg`);
      if (thumb.exists) thumb.delete();
    }
  } catch {
    // A file that will not delete is only wasted space.
  }
}

export async function readBase64(uri: string): Promise<string | null> {
  try {
    const file = new File(uri);
    return file.exists ? await file.base64() : null;
  } catch {
    return null;
  }
}

export async function readBytes(uri: string): Promise<ArrayBuffer> {
  return new File(uri).arrayBuffer();
}

export function fileSize(uri: string): number {
  return new File(uri).size ?? 0;
}

/** Account deletion: every capture's working files and every thumbnail on this phone. */
export function discardEverything() {
  known.clear();
  for (const dir of [captures(), thumbs()]) {
    try {
      if (dir.exists) dir.delete();
    } catch {
      // A folder that will not delete is only wasted space.
    }
  }
}
