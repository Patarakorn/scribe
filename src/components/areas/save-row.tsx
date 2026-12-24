import { useState } from 'react';
import { Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Shimmer, ShimmerText } from '@/components/shimmer';
import { Thumb } from '@/components/thumb';
import { rawName } from '@/lib/capture-logic';
import { rowMeta, type SaveRow as Row } from '@/lib/library-logic';
import { useTheme } from '@/providers/theme';

const THUMB = { size: 64, radius: 14 };
// A save that has just been read comes into focus. (The board also blurs it; iOS has no blur filter for views.)
const SETTLE = { from: { opacity: 0.2 }, to: { opacity: 1 } } as const;

/**
 * One save in an Area's list, in one of four states: being read, could not be read, still on this
 * phone, or ready (PRD 6.4). A ready row opens its save.
 */
export function SaveRow({ row, onRetry, onOpen }: { row: Row; onRetry: () => void; onOpen?: () => void }) {
  const { colors, reduceMotion } = useTheme();
  const { item, kind } = row;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const meta = { fontSize: 12.5, color: colors.t3 };
  const strong = { fontSize: 16, fontWeight: '600' as const, color: colors.t1 };

  // Only a row that was seen being read settles in; rows that arrive ready are simply there.
  const [seen, setSeen] = useState(kind);
  const [settles, setSettles] = useState(false);
  if (kind !== seen) {
    setSeen(kind);
    if (kind === 'ready' && seen === 'reading') setSettles(true);
  }

  const frame = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 14, minHeight: 84, paddingVertical: 10 };

  if (kind === 'reading') {
    return (
      <View style={frame}>
        <Shimmer style={{ width: THUMB.size, height: THUMB.size, borderRadius: THUMB.radius }} />
        <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
          <ShimmerText style={{ fontSize: 16, fontWeight: '600' }}>Reading…</ShimmerText>
          <Shimmer style={{ height: 10, borderRadius: 5, width: '82%' }} />
          <Text numberOfLines={1} style={meta}>
            {rowMeta(item, kind, new Date(), zone)}
          </Text>
        </View>
      </View>
    );
  }

  if (kind === 'failed') {
    return (
      <View style={frame}>
        <Thumb item={item} {...THUMB} icon="warn" iconColor={colors.red} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={strong}>
            Couldn’t read this
          </Text>
          <Text numberOfLines={1} style={meta}>
            {rawName(item, zone)}
          </Text>
        </View>
        <Press
          onPress={onRetry}
          hitSlop={{ top: 4, bottom: 4 }}
          accessibilityRole="button"
          accessibilityLabel="Retry"
          style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, backgroundColor: colors.s2, justifyContent: 'center' }}>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.t1 }}>Retry</Text>
        </Press>
      </View>
    );
  }

  if (kind === 'queued') {
    return (
      <View style={frame}>
        <Thumb item={item} {...THUMB} faint />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={1} style={strong}>
            {rawName(item, zone)}
          </Text>
          <Text numberOfLines={1} style={meta}>
            Saved on this iPhone
          </Text>
        </View>
        <View accessible accessibilityRole="image" accessibilityLabel="Waiting to send">
          <Icon name="cloudOff" size={20} color={colors.t3} />
        </View>
      </View>
    );
  }

  return (
    <Animated.View style={settles && !reduceMotion ? { animationName: SETTLE, animationDuration: 500, animationTimingFunction: 'ease-out', animationFillMode: 'both' } : null}>
      <Press onPress={onOpen} disabled={!onOpen} accessibilityRole="button" testID={`save-${item.id}`} style={frame}>
        <Thumb item={item} {...THUMB} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text numberOfLines={2} style={[strong, { lineHeight: 20 }]}>
            {item.title ?? rawName(item, zone)}
          </Text>
          {item.dek ? (
            <Text numberOfLines={1} style={{ fontSize: 14, color: colors.t2 }}>
              {item.dek}
            </Text>
          ) : null}
          <Text numberOfLines={1} style={meta}>
            {rowMeta(item, kind, new Date(), zone)}
          </Text>
        </View>
      </Press>
    </Animated.View>
  );
}
