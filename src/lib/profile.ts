import { BUCKET_DERIVED } from '@scribe/shared/capture';
import { audioDeleteAfter, BUCKET_AUDIO } from '@scribe/shared/recording';
import { useMutation, useQuery } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { readBytes } from '@/lib/files';
import { avatarCrop, avatarPath } from '@/lib/profile-logic';
import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

export type ProfileSettings = {
  alerts_on?: boolean;
  suggestions_on?: boolean;
  increased_contrast?: boolean;
  /** Off: a recording's audio goes seven days after it ends. Kept unless turned off (M10). */
  keep_audio?: boolean;
  /** The language Scribe writes in (M17): a code from LANGUAGES, or "auto" for the source's own. */
  language?: string;
};
export type Profile = { id: string; display_name: string | null; avatar_path: string | null; settings: ProfileSettings };

const profileKey = (userId: string | undefined) => ['profile', userId] as const;

/** The signed-in person's own row. The row is created by the database when the account is added. */
export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: profileKey(userId),
    enabled: Boolean(userId),
    queryFn: async (): Promise<Profile> => {
      const { data, error } = await supabase.from('profiles').select('id, display_name, avatar_path, settings').eq('id', userId!).single();
      if (error) throw error;
      return data as Profile;
    },
  });
}

/**
 * Saves one or more of the Profile switches. The screen changes at once and goes back if the save
 * fails. Only the switches named are changed, so two quick taps on different ones both hold.
 */
export function useSetSettings(userId: string | undefined) {
  const key = profileKey(userId);
  return useMutation({
    mutationFn: async (change: ProfileSettings) => {
      const current = queryClient.getQueryData<Profile>(key);
      const settings = { ...current?.settings, ...change };
      const { error } = await supabase.from('profiles').update({ settings }).eq('id', userId!);
      if (error) throw error;
    },
    onMutate: async (change: ProfileSettings) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Profile>(key);
      if (previous) queryClient.setQueryData<Profile>(key, { ...previous, settings: { ...previous.settings, ...change } });
      return { previous, change };
    },
    onError: (_error, _change, context) => {
      // Only the switches this save touched go back; a later tap on another one is kept.
      const now = queryClient.getQueryData<Profile>(key);
      if (!now || !context?.previous) return;
      const back: Record<string, unknown> = {};
      for (const name of Object.keys(context.change) as (keyof ProfileSettings)[]) back[name] = context.previous.settings[name];
      queryClient.setQueryData<Profile>(key, { ...now, settings: { ...now.settings, ...back } });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** How many saves and Areas the person has, for the line under their name on Profile. */
export function useCounts(userId: string | undefined) {
  return useQuery({
    queryKey: ['counts', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const [items, areas] = await Promise.all([
        supabase.from('items').select('id', { count: 'exact', head: true }).is('deleted_at', null),
        supabase.from('areas').select('id', { count: 'exact', head: true }).is('deleted_at', null),
      ]);
      if (items.error) throw items.error;
      if (areas.error) throw areas.error;
      return { saves: items.count ?? 0, areas: areas.count ?? 0 };
    },
  });
}

// ---------------------------------------------------------------- name and picture

/** Shows a change to the person's own row at once, and puts the old row back if the save fails. */
async function patchProfile(userId: string, patch: Partial<Pick<Profile, 'display_name' | 'avatar_path'>>): Promise<boolean> {
  const key = profileKey(userId);
  await queryClient.cancelQueries({ queryKey: key });
  const before = queryClient.getQueryData<Profile>(key);
  if (before) queryClient.setQueryData<Profile>(key, { ...before, ...patch });
  const { error } = await supabase.from('profiles').update(patch).eq('id', userId);
  if (error && before) queryClient.setQueryData<Profile>(key, before);
  return !error;
}

/** The name shown on Profile. Null goes back to the name made from the email address. */
export function saveName(userId: string, name: string | null): Promise<boolean> {
  return patchProfile(userId, { display_name: name });
}

/**
 * The person's own picture: the middle square of what they picked, made small on the phone, kept
 * in their own folder of the private `derived` bucket. The picture it replaces is removed.
 */
export async function uploadAvatar(userId: string, sourceUri: string): Promise<boolean> {
  try {
    const full = await ImageManipulator.manipulate(sourceUri).renderAsync();
    const cut = avatarCrop(full.width, full.height);
    const image = await ImageManipulator.manipulate(full).crop(cut.crop).resize(cut.size).renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    const path = avatarPath(userId, Crypto.randomUUID());
    const sent = await supabase.storage.from(BUCKET_DERIVED).upload(path, await readBytes(saved.uri), { contentType: 'image/jpeg', upsert: true });
    if (sent.error) return false;
    const old = queryClient.getQueryData<Profile>(profileKey(userId))?.avatar_path;
    if (!(await patchProfile(userId, { avatar_path: path }))) return false;
    if (old) void supabase.storage.from(BUCKET_DERIVED).remove([old]);
    return true;
  } catch {
    return false;
  }
}

export async function removeAvatar(userId: string): Promise<boolean> {
  const old = queryClient.getQueryData<Profile>(profileKey(userId))?.avatar_path;
  if (!old) return true;
  if (!(await patchProfile(userId, { avatar_path: null }))) return false;
  void supabase.storage.from(BUCKET_DERIVED).remove([old]);
  return true;
}

// ---------------------------------------------------------------- audio

/**
 * "Keep original audio" changed: the recordings already made follow it. Off gives each one that
 * still has its audio seven more days; on takes those days back. Audio the person deleted
 * themself (its day has passed) stays deleted.
 */
export async function applyKeepAudio(keep: boolean): Promise<boolean> {
  const now = new Date();
  const audio = supabase.from('items').update({ audio_delete_after: keep ? null : audioDeleteAfter(now) }).eq('type', 'recording').is('audio_deleted_at', null).is('deleted_at', null);
  const { error } = await (keep ? audio.gt('audio_delete_after', now.toISOString()) : audio.is('audio_delete_after', null));
  return !error;
}

/**
 * Deletes the audio of one recording now; its transcript stays. The files go at once, and the
 * sweeper clears what pointed at them on its next run.
 */
export async function deleteAudioFiles(userId: string, itemId: string): Promise<void> {
  const folder = `${userId}/${itemId}`;
  const listed = await supabase.storage.from(BUCKET_AUDIO).list(folder, { limit: 1000 });
  const paths = (listed.data ?? []).map((entry) => `${folder}/${entry.name}`);
  if (paths.length > 0) await supabase.storage.from(BUCKET_AUDIO).remove(paths);
}
