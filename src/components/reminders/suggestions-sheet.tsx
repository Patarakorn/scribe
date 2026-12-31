import { Text, useWindowDimensions, View } from 'react-native';

import { CardAction } from '@/components/capture/review-card';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Sheet, SheetTitle } from '@/components/sheet';
import { Thumb } from '@/components/thumb';
import { DismissScrollView } from '@/lib/drag-dismiss';
import type { ItemRow } from '@/lib/library-logic';
import type { SuggestionCard as Suggestion } from '@/lib/reminders-logic';
import { useTheme } from '@/providers/theme';

type Props = {
  open: boolean;
  cards: readonly Suggestion[];
  items: Readonly<Record<string, ItemRow | undefined>>;
  onAdd: (card: Suggestion) => void;
  /** A tap on a suggestion's words: opens the reminder sheet filled in, to change it before adding (M12). */
  onEdit: (card: Suggestion) => void;
  onDismiss: (id: string) => void;
  onAddAll: () => void;
  /** M17: every suggestion put away at once, with one Undo. */
  onDismissAll: () => void;
  onClose: () => void;
};

/**
 * Every reminder Scribe suggested and nobody has answered (M10): Reminders shows the first on one
 * card, and this sheet holds them all, each with its own Add and Dismiss, and Add all and Dismiss all
 * for the lot (M17).
 */
export function SuggestionsSheet({ open, cards, items, onAdd, onEdit, onDismiss, onAddAll, onDismissAll, onClose }: Props) {
  const { colors } = useTheme();
  const { height } = useWindowDimensions();
  return (
    <Sheet open={open} onClose={onClose} testID="suggestions-sheet" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      <SheetTitle>Suggested reminders</SheetTitle>
      <DismissScrollView style={{ maxHeight: height * 0.56 }} showsVerticalScrollIndicator={false}>
        {cards.map((card, index) => {
          const item = card.itemId ? items[card.itemId] : undefined;
          return (
            <View key={card.id} testID={`suggestion-row-${index}`} style={{ paddingTop: 12, borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colors.line }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 4 }}>
                {item ? (
                  <Thumb item={item} size={40} radius={10} iconSize={19} />
                ) : (
                  <View style={{ width: 40, height: 40, borderRadius: 10, borderCurve: 'continuous', backgroundColor: colors.field, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="bell" size={19} color={colors.t2} />
                  </View>
                )}
                {/* The words open the reminder sheet (M12): the block takes the touch, the first line is the button a screen reader finds. */}
                <Press onPress={() => onEdit(card)} accessible={false} style={{ flex: 1, minWidth: 0 }}>
                  <Text onPress={() => onEdit(card)} suppressHighlighting accessibilityRole="button" accessibilityHint="Change it before adding" testID={`suggestion-row-edit-${index}`} style={{ fontSize: 15.5, lineHeight: 20, fontWeight: '600', color: colors.t1 }}>
                    {card.text}
                  </Text>
                  {card.meta ? (
                    <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3, marginTop: 2 }}>
                      {card.meta}
                    </Text>
                  ) : null}
                </Press>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 2 }}>
                <CardAction label="Dismiss" quiet onPress={() => onDismiss(card.id)} testID={`suggestion-row-dismiss-${index}`} />
                <CardAction label="Add" onPress={() => onAdd(card)} testID={`suggestion-row-add-${index}`} />
              </View>
            </View>
          );
        })}
      </DismissScrollView>
      {/* Dismiss all is the quiet one: adding is what the sheet is for, and its Undo is one tap away. */}
      <View style={{ paddingTop: 12, flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <PrimaryButton label={cards.length === 1 ? 'Dismiss' : 'Dismiss all'} tone="quiet" onPress={onDismissAll} testID="suggestions-dismiss-all" />
        </View>
        <View style={{ flex: 1 }}>
          <PrimaryButton label={cards.length === 1 ? 'Add' : `Add all ${cards.length}`} onPress={onAddAll} testID="suggestions-add-all" />
        </View>
      </View>
    </Sheet>
  );
}
