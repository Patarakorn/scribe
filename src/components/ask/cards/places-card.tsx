import type { PlacesCard as PlacesCardData } from '@scribe/shared/ask';
import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { useTheme } from '@/providers/theme';

/** The places a save holds, numbered. Every row opens the save; the footer opens its map. */
export function PlacesCard({ card, onOpen }: { card: PlacesCardData; onOpen: (itemId: string, view?: string) => void }) {
  const { colors } = useTheme();
  const open = () => onOpen(card.item_id);
  return (
    <CardShell testID="card-places" style={{ paddingVertical: 4, overflow: 'hidden' }}>
      <View style={{ paddingTop: 12, paddingHorizontal: 16, paddingBottom: 6, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: '600', color: colors.t1 }}>
          {card.title}
        </Text>
        <Text style={{ fontSize: 13, color: colors.t3 }}>{card.meta}</Text>
      </View>
      {card.rows.map((row, index) => (
        <Press
          key={`${row.name}:${index}`}
          onPress={open}
          flashRadius={0}
          accessibilityRole="button"
          accessibilityLabel={[`${index + 1}. ${row.name}`, row.neighborhood].filter(Boolean).join(', ')}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 7, paddingHorizontal: 16, minHeight: 60 }}>
          <Text style={[{ width: 16, fontSize: 13, color: colors.t3 }, tabular]}>{index + 1}</Text>
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
              {row.name}
            </Text>
            {row.neighborhood ? (
              <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
                {row.neighborhood}
              </Text>
            ) : null}
          </View>
          <View style={{ width: 58, height: 44, borderRadius: 11, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="pin" small color={colors.t2} />
          </View>
        </Press>
      ))}
      {/* "All 6 on the map" only when some places are not listed; otherwise no footer at all. */}
      {card.more ? (
        <Press
          onPress={() => onOpen(card.item_id, 'map')}
          flashRadius={0}
          accessibilityRole="button"
          accessibilityLabel={card.more}
          testID="places-more"
          style={{ paddingHorizontal: 16, minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '500', color: colors.t2 }}>{card.more}</Text>
          <Icon name="chevRight" small color={colors.t2} />
        </Press>
      ) : null}
    </CardShell>
  );
}
