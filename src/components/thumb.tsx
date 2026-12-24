import type { ItemType } from '@scribe/shared/items';
import { Image } from 'expo-image';
import { useMemo } from 'react';
import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { typeIcon } from '@/lib/capture-logic';
import { localThumb } from '@/lib/files';
import { useSignedUrl } from '@/lib/signed-url';
import { useTheme } from '@/providers/theme';

/**
 * A save's small picture. The copy made on this phone at capture is used when there is one;
 * otherwise a short-lived link to the stored thumbnail, which is private to its owner.
 */
export function useThumbUri(itemId: string, thumbPath: string | null): { uri: string; cacheKey?: string } | null {
  const local = useMemo(() => localThumb(itemId), [itemId]);
  const signed = useSignedUrl('derived', local ? null : thumbPath);
  return local ? { uri: local } : signed;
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
