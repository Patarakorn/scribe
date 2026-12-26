import type { ListView, TileCounts } from '@scribe/shared/reminders';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { useTheme } from '@/providers/theme';

const TILES = [
  { key: 'today', label: 'Today', icon: 'today' },
  { key: 'scheduled', label: 'Scheduled', icon: 'calendar' },
  { key: 'all', label: 'All', icon: 'tray' },
  { key: 'flagged', label: 'Flagged', icon: 'flag' },
  { key: 'completed', label: 'Completed', icon: 'done' },
] as const satisfies readonly { key: keyof TileCounts; label: string; icon: IconName }[];

const GAP = 12;
const RADIUS = 18;

/** The five lists as tiles, each in its own tint, with how many reminders it holds. Completed spans the full width. */
export function Tiles({ counts, onOpen }: { counts: TileCounts | null; onOpen: (view: ListView) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
      {TILES.map((tile, index) => {
        const tint = colors.tiles[tile.key];
        const full = index === TILES.length - 1;
        const count = counts ? String(counts[tile.key]) : '';
        return (
          <Press
            key={tile.key}
            onPress={() => onOpen(tile.key)}
            accessibilityRole="button"
            accessibilityLabel={`${tile.label}, ${count || 0}`}
            testID={`tile-${tile.key}`}
            style={{ flexBasis: full ? '100%' : '40%', flexGrow: 1, borderRadius: RADIUS, borderCurve: 'continuous', backgroundColor: tint.wash, paddingVertical: 12, paddingLeft: 12, paddingRight: 14, gap: 10 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: tint.tint, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={tile.icon} size={18} strokeWidth={2.1} color={colors.tileInk} />
              </View>
              <Text testID={`tile-${tile.key}-count`} style={{ fontSize: 27, lineHeight: 27, fontWeight: '700', letterSpacing: -0.54, fontVariant: ['tabular-nums'], color: colors.t1 }}>
                {count}
              </Text>
            </View>
            <Text style={{ fontSize: 15.5, fontWeight: '600', color: colors.t2, paddingLeft: 2 }}>{tile.label}</Text>
          </Press>
        );
      })}
    </View>
  );
}
