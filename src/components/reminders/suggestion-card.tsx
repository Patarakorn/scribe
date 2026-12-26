import { Text, View } from 'react-native';

import { CardAction } from '@/components/capture/review-card';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Thumb } from '@/components/thumb';
import type { ItemRow } from '@/lib/library-logic';
import type { SuggestionCard as Suggestion } from '@/lib/reminders-logic';
import { useTheme } from '@/providers/theme';

type Props = { card: Suggestion; item: ItemRow | undefined; onAdd: () => void; onDismiss: () => void };

/** A reminder Scribe suggested from a save, waiting for an answer (PRD 6.10): Add makes it real, Dismiss puts it away. */
export function SuggestionCard({ card, item, onAdd, onDismiss }: Props) {
  const { colors } = useTheme();
  return (
    <Glass radius={22} testID={`suggestion-${card.id}`} style={{ paddingTop: 14, paddingRight: 8, paddingBottom: 4, paddingLeft: 14, marginBottom: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingRight: 8 }}>
        {item ? (
          <Thumb item={item} size={44} radius={10} iconSize={20} />
        ) : (
          <View style={{ width: 44, height: 44, borderRadius: 10, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="bell" size={20} color={colors.t2} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontSize: 16, lineHeight: 20.8, fontWeight: '600', color: colors.t1 }}>{card.text}</Text>
          {card.meta ? (
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3, marginTop: 2 }}>
              {card.meta}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 2 }}>
        <CardAction label="Dismiss" quiet onPress={onDismiss} testID={`suggestion-dismiss-${card.id}`} />
        <CardAction label="Add" onPress={onAdd} testID={`suggestion-add-${card.id}`} />
      </View>
    </Glass>
  );
}
