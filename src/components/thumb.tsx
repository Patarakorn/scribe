import { BUCKET_DERIVED } from '@scribe/shared/capture';
import type { ItemType } from '@scribe/shared/items';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { useMemo } from 'react';
import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { typeIcon } from '@/lib/capture-logic';
import { localThumb } from '@/lib/files';
import { supabase } from '@/lib/supabase';
import { useTheme } from '@/providers/theme';

const LINK_SECONDS = 60 * 60;

/**
 * A save's small picture. The copy made on this phone at capture is used when there is one;
 * otherwise a short-lived link to the stored thumbnail, which is private to its owner.
 */
function useThumbUri(itemId: string, thumbPath: string | null): { uri: string; cacheKey?: string } | null {
  const local = useMemo(() => localThumb(itemId), [itemId]);
  const signed = useQuery({
    queryKey: ['thumb', thumbPath],
    enabled: !local && Boolean(thumbPath),
    staleTime: (LINK_SECONDS - 600) * 1000,
    gcTime: (LINK_SECONDS - 300) * 1000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from(BUCKET_DERIVED).createSignedUrl(thumbPath as string, LINK_SECONDS);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  if (local) return { uri: local };
  // The link changes every hour; the picture does not, so it is cached under its path.
  if (signed.data && thumbPath) return { uri: signed.data, cacheKey: thumbPath };
  return null;
}

type ThumbProps = {
  item: { id: string; type: ItemType; thumb_path: string | null };
  size: number;
  radius: number;
  /** Shown instead of the type's own icon, e.g. the warning on a save that could not be read. */
  icon?: IconName;
  iconColor?: string;
  iconSize?: number;
  /** Waiting saves are drawn fainter. */
  faint?: boolean;
};

/** A save's picture, or its type's icon on a plain tile when it has none. */
export function Thumb({ item, size, radius, icon, iconColor, iconSize = 22, faint = false }: ThumbProps) {
  const { colors } = useTheme();
  const source = useThumbUri(item.id, item.thumb_path);
  const shape = { width: size, height: size, borderRadius: radius, borderCurve: 'continuous' as const, backgroundColor: colors.s2 };
  if (source && !icon) {
    return <Image source={source} contentFit="cover" transition={150} accessibilityIgnoresInvertColors style={[shape, { opacity: faint ? 0.6 : 1 }]} />;
  }
  return (
    <View style={[shape, { alignItems: 'center', justifyContent: 'center' }]}>
      <Icon name={icon ?? typeIcon(item.type)} size={iconSize} color={iconColor ?? colors.t2} />
    </View>
  );
}
