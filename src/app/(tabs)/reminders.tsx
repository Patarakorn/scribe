import { Text, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { Icon, type IconName } from '@/components/icon';
import { Screen, ScreenHeader } from '@/components/screen';
import { Caption, LargeTitle } from '@/components/text';
import { useTheme } from '@/providers/theme';

const TILES = [
  { key: 'today', label: 'Today', icon: 'today' },
  { key: 'scheduled', label: 'Scheduled', icon: 'calendar' },
  { key: 'all', label: 'All', icon: 'tray' },
  { key: 'flagged', label: 'Flagged', icon: 'flag' },
  { key: 'completed', label: 'Completed', icon: 'done' },
] as const satisfies readonly { key: string; label: string; icon: IconName }[];

const GAP = 12;

export default function Reminders() {
  const { colors } = useTheme();
  return (
    <Screen>
      <ScreenHeader title={<LargeTitle>Reminders</LargeTitle>} actions={<CircleButton icon="plus" label="New reminder" />} />

      {/* Reminders arrive in M4. Until then nothing can be due, so every count is zero. */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP }}>
        {TILES.map((tile, index) => {
          const tint = colors.tiles[tile.key];
          const full = index === TILES.length - 1;
          return (
            <View
              key={tile.key}
              accessible
              accessibilityLabel={`${tile.label}, 0`}
              testID={`tile-${tile.key}`}
              style={{
                flexBasis: full ? '100%' : '40%',
                flexGrow: 1,
                borderRadius: 18,
                borderCurve: 'continuous',
                backgroundColor: tint.wash,
                paddingVertical: 12,
                paddingLeft: 12,
                paddingRight: 14,
                gap: 10,
              }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: tint.tint, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={tile.icon} size={18} strokeWidth={2.1} color={colors.tileInk} />
                </View>
                <Text style={{ fontSize: 27, lineHeight: 27, fontWeight: '700', letterSpacing: -0.54, fontVariant: ['tabular-nums'], color: colors.t1 }}>
                  0
                </Text>
              </View>
              <Text style={{ fontSize: 15.5, fontWeight: '600', color: colors.t2, paddingLeft: 2 }}>{tile.label}</Text>
            </View>
          );
        })}
      </View>

      <Caption style={{ paddingTop: 26, textAlign: 'center', fontSize: 14.5 }}>Nothing due.</Caption>
    </Screen>
  );
}
