import type { SaveCard as SaveCardData } from '@scribe/shared/ask';
import type { ItemType } from '@scribe/shared/items';
import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Thumb } from '@/components/thumb';
import { SaveLink } from '@/components/zoom-link';
import { useTheme } from '@/providers/theme';

/** One save behind an answer. A tap opens it. */
export function SaveCard({ card }: { card: SaveCardData }) {
  const { colors } = useTheme();
  return (
    <CardShell>
      <SaveLink id={card.item_id}>
        <Press
          accessibilityRole="button"
          accessibilityLabel={`${card.title}, ${card.meta}`}
          testID={`card-save-${card.item_id}`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingLeft: 10, paddingRight: 12, borderRadius: 22, borderCurve: 'continuous' }}>
          <Thumb item={{ id: card.item_id, type: card.type as ItemType, thumb_path: card.thumb_path }} size={64} radius={14} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text numberOfLines={2} style={{ fontSize: 15.5, fontWeight: '600', lineHeight: 19.5, color: colors.t1 }}>
              {card.title}
            </Text>
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
              {card.meta}
            </Text>
          </View>
          <Icon name="chevRight" small color={colors.t3} />
        </Press>
      </SaveLink>
    </CardShell>
  );
}
