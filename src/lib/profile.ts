import { useMutation, useQuery } from '@tanstack/react-query';

import { queryClient } from '@/lib/query';
import { supabase } from '@/lib/supabase';

export type ProfileSettings = { alerts_on?: boolean; suggestions_on?: boolean; increased_contrast?: boolean };
export type Profile = { id: string; display_name: string | null; settings: ProfileSettings };

const profileKey = (userId: string | undefined) => ['profile', userId] as const;

/** The signed-in person's own row. The row is created by the database when the account is added. */
export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: profileKey(userId),
    enabled: Boolean(userId),
    queryFn: async (): Promise<Profile> => {
      const { data, error } = await supabase.from('profiles').select('id, display_name, settings').eq('id', userId!).single();
      if (error) throw error;
      return data as Profile;
    },
  });
}

/** Saves the "Increase contrast" switch. The screen changes at once and goes back if the save fails. */
export function useSetIncreasedContrast(userId: string | undefined) {
  const key = profileKey(userId);
  return useMutation({
    mutationFn: async (value: boolean) => {
      const current = queryClient.getQueryData<Profile>(key);
      const settings = { ...current?.settings, increased_contrast: value };
      const { error } = await supabase.from('profiles').update({ settings }).eq('id', userId!);
      if (error) throw error;
    },
    onMutate: async (value: boolean) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<Profile>(key);
      if (previous) {
        queryClient.setQueryData<Profile>(key, { ...previous, settings: { ...previous.settings, increased_contrast: value } });
      }
      return { previous };
    },
    onError: (_error, _value, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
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
