import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import type { CaptureFile } from '@/lib/capture-logic';
import { captureDir, copyInto, fileSize, moveInto, thumbFile } from '@/lib/files';
import { conversionPlan } from '@/lib/image-logic';
import { File } from 'expo-file-system';

const ORIGINAL_QUALITY = 0.8;
const THUMB_QUALITY = 0.7;
const TRIAGE_QUALITY = 0.6;

/**
 * On-device conversion (PRD 6.2): whatever was picked becomes a JPEG no longer than 2048 px, with a
 * 256 px thumbnail and a small picture for triage. The files are kept under the capture's own folder.
 */
export async function prepareImage(id: string, sourceUri: string, name: string): Promise<CaptureFile> {
  // Rendering once gives the true size, after the photo's rotation has been applied.
  const full = await ImageManipulator.manipulate(sourceUri).renderAsync();
  const plan = conversionPlan(full.width, full.height);
  const dir = captureDir(id);

  const render = async (size: { width: number; height: number } | null, quality: number) => {
    const image = size ? await ImageManipulator.manipulate(full).resize(size).renderAsync() : full;
    return image.saveAsync({ format: SaveFormat.JPEG, compress: quality });
  };

  const [original, thumb, triage] = await Promise.all([
    render(plan.original, ORIGINAL_QUALITY),
    render(plan.thumb, THUMB_QUALITY),
    render(plan.triage, TRIAGE_QUALITY),
  ]);

  const [originalFile, thumbnail, triageFile] = await Promise.all([
    moveInto(original.uri, new File(dir, 'original.jpg')),
    moveInto(thumb.uri, thumbFile(id)),
    moveInto(triage.uri, new File(dir, 'triage.jpg')),
  ]);

  return {
    uri: originalFile.uri,
    name,
    mime: 'image/jpeg',
    bytes: fileSize(originalFile.uri),
    width: original.width,
    height: original.height,
    thumbUri: thumbnail.uri,
    triageUri: triageFile.uri,
  };
}

/** A PDF is kept as it is. */
export async function prepareDocument(id: string, sourceUri: string, name: string): Promise<CaptureFile> {
  const file = await copyInto(sourceUri, new File(captureDir(id), 'original.pdf'));
  return { uri: file.uri, name, mime: 'application/pdf', bytes: fileSize(file.uri) };
}
