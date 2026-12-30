// The sweeper (PRD 3.5, 7.3, 8.4, 14): once a day it
//   * deletes the audio of recordings whose day to go has come (audio is kept unless it was
//     given one, M10), keeping their transcripts, and finishes recordings that were never stopped (the app was removed, the
//     phone was lost) as far as their audio got;
//   * takes away a save the share card made whose picture never arrived (M15): the row and
//     the thumbnail the server kept for it;
//   * finishes an account deletion whose own job never ran;
//   * removes for good what was deleted more than an hour ago (saves, Areas, reminders,
//     conversations) with the files they had;
//   * removes files nothing points at any more: covers that were replaced, and folders whose
//     save or Area no longer exists;
//   * forgets a phone nothing has used for ninety days.
//
// It runs with the server key over every person's rows, so each change names the owner it read
// with the row. It can run twice and change nothing the second time.
import { BUCKET_DERIVED, BUCKET_ORIGINALS } from '@scribe/shared/capture';
import { BUCKET_COVERS } from '@scribe/shared/covers';
import { JOB_VERSION, type IngestJob } from '@scribe/shared/jobs';
import { audioDeleteAfterFor, BUCKET_AUDIO } from '@scribe/shared/recording';

import { discardUnder, filesUnder, purgeAccount } from './pipeline/account';
import type { Db } from './pipeline/types';

export type SweepDeps = {
  db: Db;
  /** ISO time. */
  now: () => string;
  /** Starts the read of a recording the sweeper closed. Without it the queued job waits for whoever watches the job log. */
  start?: (job: IngestJob) => Promise<void>;
};
export type SweepResult = {
  audio_deleted: number;
  closed: number;
  /** Saves with nothing in them, removed: a recording that never recorded, a card's picture that never arrived. */
  removed: number;
  /** Account deletions finished here because their own job never ran. */
  accounts: number;
  /** Saves, Areas, reminders and conversations removed for good. */
  purged: number;
  /** Files removed because nothing points at them any more. */
  files: number;
  /** Phones forgotten. */
  devices: number;
};

/** A recording left open this long is not coming back. */
export const ABANDONED_AFTER_HOURS = 48;
/**
 * A save the share card made is given this long for its picture to arrive. The address the card
 * uploads to works for two hours (Storage's own rule), so after three nothing can come any more.
 */
export const CARD_PICTURE_AFTER_HOURS = 3;
/** How long a deleted thing, or a request to delete an account, is left before it goes for good. */
export const PURGE_AFTER_MINUTES = 60;
/** A phone that nothing has used for this long is forgotten: its share token and its push token. */
export const DEVICE_STALE_DAYS = 90;
/** A file with no row is left alone this long: a capture's file can arrive before its row does. */
const ORPHAN_AFTER_HOURS = 24;
const BATCH = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The buckets whose folders are `{person}/{save}/…`. Covers are `{person}/{Area}/…`. */
const ITEM_BUCKETS = [BUCKET_ORIGINALS, BUCKET_DERIVED, BUCKET_AUDIO] as const;

type Owned = { id: string; user_id: string };

export async function sweep(deps: SweepDeps): Promise<SweepResult> {
  const { db } = deps;
  const now = deps.now();
  const result: SweepResult = { audio_deleted: 0, closed: 0, removed: 0, accounts: 0, purged: 0, files: 0, devices: 0 };

  // ------------------------------------------------------------ audio past its day
  // Audio is kept unless it was given a day to go: seven days after the recording when "Keep
  // original audio" is off, or at once when the person deleted the audio of one recording.
  const expired = await db.select<Owned>('items', { type: 'recording', audio_deleted_at: null, audio_delete_after: { lt: now } }, { columns: 'id,user_id', limit: BATCH });
  for (const item of expired) {
    const mine = { item_id: item.id, user_id: item.user_id };
    const segments = await db.select<{ audio_path: string | null }>('recording_segments', mine, { columns: 'audio_path' });
    const paths = segments.map((segment) => segment.audio_path).filter((path): path is string => typeof path === 'string' && path.startsWith(`${item.user_id}/${item.id}/`));
    // Files first: if this stops halfway, the next run finds the same recording again.
    if (paths.length > 0) await db.discard(BUCKET_AUDIO, paths);
    await db.update('recording_segments', mine, { audio_path: null });
    await db.update('items', { id: item.id, user_id: item.user_id }, { audio_deleted_at: now });
    result.audio_deleted += 1;
  }

  // ------------------------------------------------------------ recordings that were never stopped
  const before = new Date(Date.parse(now) - ABANDONED_AFTER_HOURS * 60 * 60 * 1000).toISOString();
  const abandoned = await db.select<Owned>('items', { type: 'recording', status: 'recording', deleted_at: null, captured_at: { lt: before } }, { columns: 'id,user_id', limit: BATCH });
  for (const item of abandoned) {
    const open = { id: item.id, user_id: item.user_id, status: 'recording' };
    const segments = await db.select<{ t_end_seconds: number | null }>('recording_segments', { item_id: item.id, user_id: item.user_id }, { columns: 't_end_seconds' });
    if (segments.length === 0) {
      // Nothing was ever recorded: there is nothing to keep.
      result.removed += await db.update('items', open, { deleted_at: now });
      continue;
    }
    const seconds = Math.round(segments.reduce((latest, segment) => Math.max(latest, Number(segment.t_end_seconds) || 0), 0));
    // Its audio is kept like any other recording's, unless its owner turned "Keep original audio" off.
    const [owner] = await db.select<{ settings: { keep_audio?: boolean } | null }>('profiles', { id: item.user_id }, { columns: 'settings' });
    const goes = audioDeleteAfterFor(new Date(now), owner?.settings);
    // One statement closes it, so a Stop that arrives at the same moment and this cannot both queue a read.
    if ((await db.update('items', open, { status: 'queued', duration_seconds: seconds, recovered_seconds: seconds, audio_delete_after: goes })) !== 1) continue;
    const jobId = crypto.randomUUID();
    await db.insert('job_log', { id: jobId, user_id: item.user_id, item_id: item.id, stage: 'ingest', status: 'queued' });
    await deps.start?.({ v: JOB_VERSION, kind: 'ingest', job_id: jobId, item_id: item.id, user_id: item.user_id });
    result.closed += 1;
  }

  // ------------------------------------------------------------ a card's picture that never arrived
  // The share card saves a picture in two steps: the save (with its thumbnail, which the server
  // keeps), then the picture itself, to an address the server signed. When the second never
  // happens (the card was closed, or it was not the card at all), the save stays "queued" with a
  // thumbnail of a picture that is not there. It is removed, row and thumbnail. Nothing a person
  // saved is lost by that: when the card could not finish, the picture is still on the phone,
  // and Scribe sends it as a new save when it is next opened.
  //
  // Left alone: a save whose picture did arrive (Scribe says so for it when it is next opened),
  // one whose read was queued, and everything the app made itself (no mark).
  const longAgo = new Date(Date.parse(now) - CARD_PICTURE_AFTER_HOURS * 60 * 60 * 1000).toISOString();
  const waiting = await db.select<Owned & { original_path: string | null }>(
    'items',
    { card_device_id: { not: null }, status: 'queued', deleted_at: null, original_mime: 'image/jpeg', created_at: { lt: longAgo } },
    { columns: 'id,user_id,original_path', limit: BATCH },
  );
  for (const item of waiting) {
    const folder = `${item.user_id}/${item.id}`;
    // Only a save whose files are where the server puts them: its own folder under its owner's.
    if (!UUID.test(item.id) || !UUID.test(item.user_id) || item.original_path !== `${folder}/original.jpg`) continue;
    const queued = await db.select('job_log', { item_id: item.id, user_id: item.user_id, stage: 'ingest' }, { columns: 'id', limit: 1 });
    if (queued.length > 0) continue;
    if ((await filesUnder(db, BUCKET_ORIGINALS, folder)).length > 0) continue;
    // Files first: if this stops halfway, the row is still there and the next run finds it again.
    await discardUnder(db, BUCKET_DERIVED, folder);
    // Still queued and not deleted, in the same statement: a save that moved on meanwhile is not touched.
    await db.remove('items', { id: item.id, user_id: item.user_id, status: 'queued', deleted_at: null });
    result.removed += 1;
  }

  const hourAgo = new Date(Date.parse(now) - PURGE_AFTER_MINUTES * 60 * 1000).toISOString();

  // ------------------------------------------------------------ account deletions nobody finished
  // The job normally does this within a minute. One still here an hour later was lost on the way.
  const leaving = await db.select<{ id: string }>('profiles', { delete_requested_at: { lt: hourAgo } }, { columns: 'id', limit: BATCH });
  for (const profile of leaving) {
    await purgeAccount(profile.id, { db });
    result.accounts += 1;
  }

  // ------------------------------------------------------------ what was deleted an hour ago
  // Files first: if this stops halfway, the row is still there and the next run finds it again.
  const deleted = { deleted_at: { lt: hourAgo } };
  for (const item of await db.select<Owned>('items', deleted, { columns: 'id,user_id', limit: BATCH })) {
    for (const bucket of ITEM_BUCKETS) await discardUnder(db, bucket, `${item.user_id}/${item.id}`);
    await db.remove('items', { id: item.id, user_id: item.user_id });
    result.purged += 1;
  }
  for (const area of await db.select<Owned>('areas', deleted, { columns: 'id,user_id', limit: BATCH })) {
    await discardUnder(db, BUCKET_COVERS, `${area.user_id}/${area.id}`);
    await db.remove('areas', { id: area.id, user_id: area.user_id });
    result.purged += 1;
  }
  for (const table of ['reminders', 'conversations']) {
    for (const row of await db.select<Owned>(table, deleted, { columns: 'id,user_id', limit: BATCH })) {
      await db.remove(table, { id: row.id, user_id: row.user_id });
      result.purged += 1;
    }
  }

  // ------------------------------------------------------------ files nothing points at
  const dayAgo = Date.parse(now) - ORPHAN_AFTER_HOURS * 60 * 60 * 1000;
  /** False for a file stored so recently that its row may still be on the way. */
  const settled = (entry: { created_at?: string }) => !entry.created_at || Date.parse(entry.created_at) < dayAgo;
  /** Of these ids, the ones that still have a row of this person's. Asked a hundred at a time. */
  const existing = async (table: string, userId: string, ids: string[]): Promise<Set<string>> => {
    const found = new Set<string>();
    for (let at = 0; at < ids.length; at += 100) {
      const rows = await db.select<{ id: string }>(table, { user_id: userId, id: ids.slice(at, at + 100) }, { columns: 'id' });
      for (const row of rows) found.add(row.id);
    }
    return found;
  };
  /** Deletes a folder with no row behind it, unless something in it is new. */
  const discardOrphan = async (bucket: string, folder: string) => {
    const entries = await db.list(bucket, folder);
    if (!entries.every(settled)) return;
    const paths = await filesUnder(db, bucket, folder);
    if (paths.length > 0) await db.discard(bucket, paths);
    result.files += paths.length;
  };

  for (const bucket of ITEM_BUCKETS) {
    for (const person of await db.list(bucket, '')) {
      if (!person.folder || !UUID.test(person.name)) continue;
      // Only folders named like a save are looked at: anything else is not this sweep's to judge.
      const folders = (await db.list(bucket, person.name)).filter((entry) => entry.folder && UUID.test(entry.name)).map((entry) => entry.name);
      const kept = await existing('items', person.name, folders);
      for (const folder of folders) {
        if (!kept.has(folder)) await discardOrphan(bucket, `${person.name}/${folder}`);
      }
    }
  }

  for (const person of await db.list(BUCKET_COVERS, '')) {
    if (!person.folder || !UUID.test(person.name)) continue;
    const folders = (await db.list(BUCKET_COVERS, person.name)).filter((entry) => entry.folder && UUID.test(entry.name)).map((entry) => entry.name);
    const areas = new Map<string, { cover_path: string | null; cover_alternates: unknown; cover_status: string | null }>();
    for (let at = 0; at < folders.length; at += 100) {
      const rows = await db.select<{ id: string; cover_path: string | null; cover_alternates: unknown; cover_status: string | null }>(
        'areas',
        { user_id: person.name, id: folders.slice(at, at + 100) },
        { columns: 'id,cover_path,cover_alternates,cover_status' },
      );
      for (const row of rows) areas.set(row.id, row);
    }
    for (const folder of folders) {
      const area = areas.get(folder);
      if (!area) {
        await discardOrphan(BUCKET_COVERS, `${person.name}/${folder}`);
        continue;
      }
      // New covers are stored before the Area points at them, so one being painted is left alone.
      if (area.cover_status === 'painting') continue;
      const used = new Set<string>([area.cover_path, ...(Array.isArray(area.cover_alternates) ? area.cover_alternates : [])].filter((path): path is string => typeof path === 'string'));
      const replaced = (await db.list(BUCKET_COVERS, `${person.name}/${folder}`))
        .filter((entry) => !entry.folder && settled(entry))
        .map((entry) => `${person.name}/${folder}/${entry.name}`)
        .filter((path) => !used.has(path));
      if (replaced.length > 0) await db.discard(BUCKET_COVERS, replaced);
      result.files += replaced.length;
    }
  }

  // ------------------------------------------------------------ phones nothing uses any more
  // The app marks its phone as used every day it is opened, and the share card does when it saves.
  const stale = new Date(Date.parse(now) - DEVICE_STALE_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const unused = [
    ...(await db.select<Owned>('devices', { last_used_at: { lt: stale } }, { columns: 'id,user_id', limit: BATCH })),
    ...(await db.select<Owned>('devices', { last_used_at: null, created_at: { lt: stale } }, { columns: 'id,user_id', limit: BATCH })),
  ];
  for (const device of unused) {
    await db.remove('devices', { id: device.id, user_id: device.user_id });
    result.devices += 1;
  }
  return result;
}
