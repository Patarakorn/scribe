import { Text, View } from 'react-native';

import { CardAction } from '@/components/capture/review-card';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Thumb } from '@/components/thumb';
import type { ItemRow } from '@/lib/library-logic';
import type { SuggestionCard as Suggestion } from '@/lib/reminders-logic';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

type Props = {
  card: Suggestion;
  item: ItemRow | undefined;
  onAdd: () => void;
  onDismiss: () => void;
  /** A tap on the words: opens the reminder sheet filled in, to change the title or the day before adding (M12). */
  onEdit?: () => void;
  /** "2 more suggestions": the others wait behind this card, and this line opens them all. */
  more?: string | null;
  onMore?: () => void;
};

/** A reminder Scribe suggested from a save, waiting for an answer (PRD 6.10): Add makes it real, Dismiss puts it away. */
export function SuggestionCard({ card, item, onAdd, onDismiss, onEdit, more, onMore }: Props) {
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
        {/* The words open the reminder sheet (M12). The block takes the touch; the first line is the button a screen reader finds, so both lines are still read as they were. */}
        <Press onPress={onEdit} disabled={!onEdit} accessible={false} style={{ flex: 1, minWidth: 0 }}>
          {/* Two lines at most, so the card is one height and the lists under it do not move. */}
          <Text numberOfLines={2} onPress={onEdit} suppressHighlighting accessibilityRole={onEdit ? 'button' : undefined} accessibilityHint={onEdit ? 'Change it before adding' : undefined} testID={`suggestion-edit-${card.id}`} style={{ fontSize: 16, lineHeight: 20.8, fontWeight: '600', color: colors.t1 }}>
            {card.text}
          </Text>
          {card.meta ? (
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3, marginTop: 2 }}>
              {card.meta}
            </Text>
          ) : null}
        </Press>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
        {more && onMore ? (
          <Press onPress={onMore} accessibilityRole="button" accessibilityLabel={more} accessibilityHint="Shows every suggestion" testID="suggestions-more" style={{ flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: layout.minTouch }}>
            <Text style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>{more}</Text>
            <Icon name="chevRight" small color={colors.t3} />
          </Press>
        ) : null}
        <View style={{ flex: 1 }} />
        <CardAction label="Dismiss" quiet onPress={onDismiss} testID={`suggestion-dismiss-${card.id}`} />
        <CardAction label="Add" onPress={onAdd} testID={`suggestion-add-${card.id}`} />
      </View>
    </Glass>
  );
}
