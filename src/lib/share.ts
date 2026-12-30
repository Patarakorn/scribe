import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';

import {
  addUnrevoked,
  APP_GROUP,
  buildShareConfig,
  captureTokenFrom,
  configFits,
  leftBehind,
  parseShareConfig,
  parseShared,
  parseUnrevoked,
  SHARE_CONFIG_FILE,
  SHARE_FOLDER,
  SHARE_INBOX_FOLDER,
  SHARE_OUTBOX_FOLDER,
  type ShareArea,
  type ShareConfig,
  type Shared,
  type SharedImage,
  type SharedLink,
  type Unrevoked,
} from '@/lib/share-logic';
import { handoversToTake, handoverVerdict, parseHandover, type Handover } from '@/lib/quick-capture-logic';
import { syncDevice } from '@/lib/push';
import { supabase } from '@/lib/supabase';

// The app's side of the share card (PRD 6.14). At sign-in this phone gets a capture token: the
// token goes into the App Group's folder for the card, and only its hash goes to the server. At
// sign-out both are removed. Links and pictures the card could not send wait in the same folder,
// and so do pictures the "Save to Scribe" action hands over to be written about (M15).
//
// The token is never logged, and never leaves this file except into that folder.

const PROJECT_URL = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
/** Where the database lives (see capture-api). */
const FUNCTION_REGION = 'us-east-2';

/** The shared folder, or null where there is none (a build without the App Group). */
function folder(): Directory | null {
  try {
    const group = Paths.appleSharedContainers?.[APP_GROUP];
    return group ? new Directory(group, SHARE_FOLDER) : null;
  } catch {
    return null;
  }
}

function readConfig(): ShareConfig | null {
  try {
    const dir = folder();
    if (!dir) return null;
    const file = new File(dir, SHARE_CONFIG_FILE);
    return file.exists ? parseShareConfig(file.textSync()) : null;
  } catch {
    return null;
  }
}

function writeConfig(config: ShareConfig): boolean {
  try {
    const dir = folder();
    if (!dir) return false;
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const file = new File(dir, SHARE_CONFIG_FILE);
    if (!file.exists) file.create({ overwrite: true });
    file.write(JSON.stringify(config));
    return true;
  } catch {
    return false;
  }
}

function removeConfig() {
  try {
    const dir = folder();
    if (!dir) return;
    const file = new File(dir, SHARE_CONFIG_FILE);
    if (file.exists) file.delete();
  } catch {
    // Nothing to remove.
  }
}

// Rows in `devices` that could not be removed when their token was dropped (no connection at
// sign-out, or a session that ended by itself). Kept in the app's own folder, ids only, and
// removed the next time their owner is signed in on this phone.
const unrevokedFile = () => new File(Paths.document, 'share-unrevoked.json');

function readUnrevoked(): Unrevoked[] {
  try {
    const file = unrevokedFile();
    return file.exists ? parseUnrevoked(file.textSync()) : [];
  } catch {
    return [];
  }
}

function writeUnrevoked(list: readonly Unrevoked[]) {
  try {
    const file = unrevokedFile();
    if (list.length === 0) {
      if (file.exists) file.delete();
      return;
    }
    if (!file.exists) file.create({ overwrite: true });
    file.write(JSON.stringify(list));
  } catch {
    // Not kept: the row then stays known to the server, as it did before this list existed.
  }
}

const forgetUnrevoked = (deviceIds: readonly string[]) => {
  if (deviceIds.length > 0) writeUnrevoked(readUnrevoked().filter((entry) => !deviceIds.includes(entry.device_id)));
};

/** Removes this person's left-behind token rows from the server. What cannot be removed now stays listed. */
async function revokeLeftBehind(userId: string, inUse: string | null) {
  const ids = leftBehind(readUnrevoked(), userId, inUse);
  if (ids.length === 0) return;
  const removed = await supabase.from('devices').delete().in('id', ids);
  if (!removed.error) forgetUnrevoked(ids);
}

let working: Promise<void> | null = null;
/** The person whose token was checked since the app started: after that only the Areas are kept fresh. */
let ensuredFor: string | null = null;

/**
 * Makes sure the card can save for this person. A token that is already there and still known to
 * the server is kept; otherwise a new one is made. Safe to call at every launch.
 */
export function ensureShareAccess(userId: string, areas: readonly ShareArea[]): Promise<void> {
  if (ensuredFor === userId) {
    refreshShareAreas(userId, areas);
    return Promise.resolve();
  }
  working ??= (async () => {
    if (!folder() || !PROJECT_URL || !PUBLISHABLE_KEY) return;
    const stored = readConfig();
    const storedRow: Unrevoked | null = stored ? { user_id: stored.user_id, device_id: stored.device_id } : null;
    const fits = configFits(stored, { url: PROJECT_URL, key: PUBLISHABLE_KEY, userId });
    await revokeLeftBehind(userId, fits ? stored.device_id : null).catch(() => undefined);
    if (fits) {
      const known = await supabase.from('devices').select('id').eq('id', stored.device_id).maybeSingle();
      // Could not ask (no connection): what is there stays.
      if (known.error || known.data) {
        writeConfig({ ...stored, region: FUNCTION_REGION, areas: [...areas] });
        if (known.data) {
          ensuredFor = userId;
          void syncDevice(stored.device_id);
        }
        return;
      }
    } else if (storedRow) {
      // Somebody else's, or another project's. Its row is theirs to remove.
      writeUnrevoked(addUnrevoked(readUnrevoked(), storedRow));
      removeConfig();
    }

    const token = captureTokenFrom(Crypto.getRandomBytes(32));
    const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token);
    const made = await supabase.from('devices').insert({ capture_token_hash: hash }).select('id').single();
    if (made.error || !made.data) return;
    const written = writeConfig(buildShareConfig({ url: PROJECT_URL, key: PUBLISHABLE_KEY, region: FUNCTION_REGION, token, userId, deviceId: made.data.id, areas }));
    // A token the card cannot read is of no use to anyone.
    if (!written) await supabase.from('devices').delete().eq('id', made.data.id);
    else {
      ensuredFor = userId;
      void syncDevice(made.data.id);
    }
  })()
    .catch(() => undefined)
    .finally(() => {
      working = null;
    });
  return working;
}

/** Alerts were just allowed: this phone's row learns where to reach it. */
export function syncThisDevice(userId: string) {
  const stored = readConfig();
  if (stored && stored.user_id === userId) void syncDevice(stored.device_id);
}

/** The Areas changed: the card should offer the new ones. */
function refreshShareAreas(userId: string, areas: readonly ShareArea[]) {
  const stored = readConfig();
  if (!stored || stored.user_id !== userId) return;
  const same = stored.areas.length === areas.length && stored.areas.every((area, index) => area.id === areas[index]!.id && area.name === areas[index]!.name && area.emoji === areas[index]!.emoji);
  if (!same) writeConfig({ ...stored, areas: [...areas] });
}

/**
 * Signing out: the card loses its token at once, and the server forgets it while the session can
 * still ask. Links and pictures waiting in the folder are removed with it, as the next person must
 * not get them.
 */
export async function revokeShareAccess(): Promise<void> {
  await working?.catch(() => undefined);
  const stored = readConfig();
  forgetShareAccess();
  if (!stored) return;
  // Signing out does not wait long for a server that cannot be reached. Nothing on this phone
  // holds the token any more, and its row stays listed until the server has removed it.
  const asked = Promise.resolve(supabase.from('devices').delete().eq('id', stored.device_id))
    .then((removed) => {
      if (!removed.error) forgetUnrevoked([stored.device_id]);
    })
    .catch(() => undefined);
  await Promise.race([asked, new Promise((done) => setTimeout(done, 3000))]);
}

/** The session is gone: nothing of it stays in the shared folder. */
export function forgetShareAccess() {
  ensuredFor = null;
  // The server may still know the token's row: remembered, so its owner's next sign-in removes it.
  const stored = readConfig();
  if (stored) writeUnrevoked(addUnrevoked(readUnrevoked(), { user_id: stored.user_id, device_id: stored.device_id }));
  removeConfig();
  clearBoxes();
}

/** Account deletion: the card's access, what it kept and the list of rows to remove later. The server removes the rows itself. */
export function wipeShareAccess() {
  ensuredFor = null;
  removeConfig();
  clearBoxes();
  writeUnrevoked([]);
}

/** One of the two folders under `share/`, or null where there is none. */
function box(name: string): Directory | null {
  const dir = folder();
  return dir ? new Directory(dir, name) : null;
}

/** Every file in one of the two folders: the JSON files and the pictures beside them. */
function filesIn(name: string): File[] {
  try {
    const dir = box(name);
    if (!dir?.exists) return [];
    return dir.list().filter((entry): entry is File => entry instanceof File);
  } catch {
    return [];
  }
}

const outboxFiles = () => filesIn(SHARE_OUTBOX_FOLDER).filter((file) => file.name.endsWith('.json'));

/** What the card kept and what was handed over, pictures included: none of it is the next person's. */
function clearBoxes() {
  for (const name of [SHARE_OUTBOX_FOLDER, SHARE_INBOX_FOLDER]) for (const file of filesIn(name)) remove(file);
  for (const file of handoverCache()) remove(file);
}

/** A picture whose JSON never came (the card or the action was stopped half way) goes after an hour. */
const ORPHAN_AFTER_MS = 60 * 60_000;

function removeOrphans(name: string) {
  const files = filesIn(name);
  const described = new Set(files.filter((file) => file.name.endsWith('.json')).map((file) => file.name.slice(0, -'.json'.length)));
  for (const file of files) {
    if (file.name.endsWith('.json')) continue;
    const stem = file.name.replace(/\.[^.]+$/, '');
    if (described.has(stem)) continue;
    try {
      const changed = file.info().modificationTime;
      if (typeof changed === 'number' && Date.now() - changed > ORPHAN_AFTER_MS) remove(file);
    } catch {
      // Cannot tell how old it is: it stays for now.
    }
  }
}

function remove(file: File) {
  try {
    if (file.exists) file.delete();
  } catch {
    // Gone already.
  }
}

/**
 * Hands over the links the card kept. Each is passed to `take` once; when `take` says it has it,
 * the file is removed. Files that cannot be read, and another person's, are removed too.
 */
export function drainShareOutbox(userId: string, take: (shared: SharedLink) => boolean): number {
  let taken = 0;
  for (const file of outboxFiles()) {
    const shared = readShared(file);
    // A picture has a file beside it and takes a moment to convert: `drainSharedPictures` hands it over.
    if (shared?.kind === 'image') continue;
    if (!shared || shared.link.userId !== userId) {
      remove(file);
      continue;
    }
    if (take(shared.link)) {
      remove(file);
      taken += 1;
    }
  }
  return taken;
}

function readShared(file: File): Shared | null {
  try {
    return parseShared(file.textSync());
  } catch {
    return null;
  }
}

let handingOver: Promise<number> | null = null;

/**
 * Hands over the pictures the card kept (M15), one at a time. `take` is given the picture and
 * where its JPEG is; when it says it has it, both files are removed. Another person's, and a
 * JSON whose picture is gone, are removed too. One run at a time: a second call while one is
 * running joins it.
 */
export function drainSharedPictures(userId: string, take: (image: SharedImage, uri: string) => Promise<boolean>): Promise<number> {
  handingOver ??= (async () => {
    let taken = 0;
    const dir = box(SHARE_OUTBOX_FOLDER);
    if (!dir?.exists) return 0;
    for (const file of outboxFiles()) {
      const shared = readShared(file);
      if (shared?.kind !== 'image') continue;
      const picture = new File(dir, shared.image.file);
      if (shared.image.userId !== userId || !picture.exists) {
        remove(file);
        remove(picture);
        continue;
      }
      const ok = await take(shared.image, picture.uri).catch(() => false);
      if (ok) {
        remove(file);
        remove(picture);
        taken += 1;
      }
    }
    removeOrphans(SHARE_OUTBOX_FOLDER);
    return taken;
  })()
    .catch(() => 0)
    .finally(() => {
      handingOver = null;
    });
  return handingOver;
}

// ------------------------------------------------------------------ pictures handed over by "Save to Scribe"

/** Where a handed-over picture sits while the compose sheet shows it: the app's own cache. */
const handoverCacheDir = () => new Directory(Paths.cache, 'handover');

function handoverCache(): File[] {
  try {
    const dir = handoverCacheDir();
    return dir.exists ? dir.list().filter((entry): entry is File => entry instanceof File) : [];
  } catch {
    return [];
  }
}

/** The JSON files in the inbox, read. Another person's, stale and unreadable ones are removed on the way. */
function readInbox(userId: string): (Handover & { json: File; picture: File })[] {
  const dir = box(SHARE_INBOX_FOLDER);
  if (!dir?.exists) return [];
  const waiting: (Handover & { json: File; picture: File })[] = [];
  for (const json of filesIn(SHARE_INBOX_FOLDER).filter((file) => file.name.endsWith('.json'))) {
    let handover: Handover | null = null;
    try {
      handover = parseHandover(json.textSync());
    } catch {
      handover = null;
    }
    const picture = handover ? new File(dir, handover.file) : null;
    if (!handover || !picture || handoverVerdict(handover, userId, Date.now()) === 'remove' || !picture.exists) {
      remove(json);
      if (picture) remove(picture);
      continue;
    }
    waiting.push({ ...handover, json, picture });
  }
  removeOrphans(SHARE_INBOX_FOLDER);
  return waiting;
}

/** How many pictures "Save to Scribe" has left for this person. Reads the folder; moves nothing of theirs. */
export function pendingHandovers(userId: string): number {
  try {
    return readInbox(userId).length;
  } catch {
    return 0;
  }
}

let taking = false;

/**
 * Takes the handed-over pictures out of the shared folder: each is copied into the app's cache,
 * where the compose sheet reads it, and removed from the folder. The oldest first, and at most as
 * many as one save holds; more wait for the next time. Empty while another call is at it.
 */
export async function takeHandovers(userId: string): Promise<(Handover & { uri: string })[]> {
  if (taking) return [];
  taking = true;
  try {
    const cache = handoverCacheDir();
    if (!cache.exists) cache.create({ intermediates: true, idempotent: true });
    // Copies from earlier times have long been converted into their saves, or were never saved.
    for (const old of handoverCache()) {
      try {
        const changed = old.info().modificationTime;
        if (typeof changed === 'number' && Date.now() - changed > ORPHAN_AFTER_MS) remove(old);
      } catch {
        // It stays until iOS clears the cache.
      }
    }
    const taken: (Handover & { uri: string })[] = [];
    for (const { json, picture, ...handover } of handoversToTake(readInbox(userId))) {
      try {
        const copy = new File(cache, handover.file);
        if (copy.exists) copy.delete();
        await picture.copy(copy);
        taken.push({ ...handover, uri: copy.uri });
      } catch {
        // Could not be copied: there is nothing to show, and trying again would end the same way.
      }
      remove(json);
      remove(picture);
    }
    return taken;
  } catch {
    return [];
  } finally {
    taking = false;
  }
}

/**
 * Test builds only: keeps a picture in the shared folder exactly as the card does when it cannot
 * reach Scribe (M15). The card would have made it a JPEG first; the app converts it again anyway.
 */
export async function keepSharedPictureForTest(userId: string, sourceUri: string, name: string, note: string | null): Promise<boolean> {
  try {
    const dir = box(SHARE_OUTBOX_FOLDER);
    if (!dir) return false;
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const id = Crypto.randomUUID();
    await new File(sourceUri).copy(new File(dir, `${id}.jpg`));
    const file = new File(dir, `${id}.json`);
    file.create({ overwrite: true });
    file.write(
      JSON.stringify({ v: 1, kind: 'image', id, user_id: userId, file: `${id}.jpg`, name, type: 'photo', captured_at: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, area_ids: [], note }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Test builds only: leaves a picture in the shared folder exactly as "Save to Scribe" does, so the
 * screen tests can check that the compose sheet opens on it the next time Scribe comes forward.
 */
export async function leaveHandoverForTest(userId: string, sourceUri: string, name: string, context: string | null): Promise<boolean> {
  try {
    const dir = box(SHARE_INBOX_FOLDER);
    if (!dir) return false;
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const id = Crypto.randomUUID();
    const extension = /\.(jpe?g|png|heic|heif|webp)$/i.exec(name)?.[1]?.toLowerCase() ?? 'png';
    await new File(sourceUri).copy(new File(dir, `${id}.${extension}`));
    const file = new File(dir, `${id}.json`);
    file.create({ overwrite: true });
    file.write(JSON.stringify({ v: 1, id, user_id: userId, file: `${id}.${extension}`, name, created_at: new Date().toISOString(), ...(context ? { context } : {}) }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Test builds only: keeps a link in the shared folder exactly as the card does when it cannot
 * reach Scribe, so the screen tests can check that it is sent the next time Scribe comes forward.
 */
export function keepSharedLinkForTest(userId: string, url: string): boolean {
  try {
    const dir = folder();
    if (!dir) return false;
    const box = new Directory(dir, SHARE_OUTBOX_FOLDER);
    if (!box.exists) box.create({ intermediates: true, idempotent: true });
    const id = Crypto.randomUUID();
    const file = new File(box, `${id}.json`);
    file.create({ overwrite: true });
    file.write(JSON.stringify({ v: 1, id, user_id: userId, url, captured_at: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, area_ids: [], note: null }));
    return true;
  } catch {
    return false;
  }
}
