import { PHOTO_MAX_BASE64 } from '@scribe/shared/ask';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

import type { QuestionPhoto } from '@/lib/ask-store';
import { fixtureFiles } from '@/lib/e2e-fixtures';
import { E2E } from '@/lib/env';
import { fitWithin } from '@/lib/image-logic';

// "A photo or screenshot · This question only" (PRD 6.3): one picture is made small and sent
// with the next question. It is not a save: nothing is uploaded to storage, and the small copy
// made here is deleted as soon as it has been read.

const EDGE = 1280;
const QUALITY = 0.6;

function discard(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // A file left in the cache is cleared by the system.
  }
}

async function shrink(uri: string): Promise<QuestionPhoto | null> {
  const full = await ImageManipulator.manipulate(uri).renderAsync();
  const size = fitWithin(full.width, full.height, EDGE);
  const image = size ? await ImageManipulator.manipulate(full).resize(size).renderAsync() : full;
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: QUALITY, base64: true });
  discard(saved.uri);
  if (!saved.base64 || saved.base64.length > PHOTO_MAX_BASE64) return null;
  return { mime: 'image/jpeg', data: saved.base64 };
}

/** `cancelled` when the person closed the picker; `failed` when the picture could not be read. */
export type PickedPhoto = { kind: 'photo'; photo: QuestionPhoto } | { kind: 'cancelled' } | { kind: 'failed' };

export async function pickQuestionPhoto(): Promise<PickedPhoto> {
  try {
    if (E2E) {
      // A test cannot drive the system's photo picker.
      const [file] = await fixtureFiles('grocery');
      const photo = file ? await shrink(file.uri) : null;
      return photo ? { kind: 'photo', photo } : { kind: 'failed' };
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1 });
    if (result.canceled || !result.assets[0]) return { kind: 'cancelled' };
    const photo = await shrink(result.assets[0].uri);
    return photo ? { kind: 'photo', photo } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}
