import type { ChecklistCard as ChecklistCardData } from '@scribe/shared/ask';
import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { checklistCount } from '@/lib/ask-logic';
import { tickActionable, useSave } from '@/lib/save';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/**
 * A save's list, to tick off inside the answer. These are the save's own rows, read as they are
 * now, so a tick here shows on the save and a tick there shows here.
 */
export function ChecklistCard({ card }: { card: ChecklistCardData }) {
  const { colors } = useTheme();
  const toast = useToast();
  const live = useSave(card.item_id).data?.actionables;
  // Until the save has been read the card shows the list as it was when the answer was written.
  const rows = card.rows.map((row) => {
    const now = live?.find((entry) => entry.id === row.id);
    return now ? { id: row.id, text: now.text, done: now.done } : row;
  });

  const tick = async (id: string) => {
    if (!live) return;
    if (!(await tickActionable(card.item_id, id))) toast.show({ text: 'Couldn’t save that tick. Try again.' });
  };

  return (
    <CardShell testID="card-checklist" style={{ paddingTop: 4, paddingBottom: 6 }}>
      <View style={{ paddingTop: 12, paddingHorizontal: 16, paddingBottom: 4, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 }}>
        <Text numberOfLines={1} style={{ flex: 1, fontSize: 16, fontWeight: '600', color: colors.t1 }}>
          {card.title}
        </Text>
        <Text testID="checklist-count" style={[{ fontSize: 13, color: colors.t3 }, tabular]}>
          {checklistCount(rows)}
        </Text>
      </View>
      {rows.map((row) => (
        <Press
          key={row.id}
          haptic
          onPress={() => void tick(row.id)}
          flashRadius={0}
          accessibilityRole="checkbox"
          accessibilityLabel={row.text}
          accessibilityState={{ checked: row.done }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: layout.minTouch, paddingHorizontal: 16, paddingVertical: 4 }}>
          <View
            style={{
              width: layout.tick,
              height: layout.tick,
              borderRadius: layout.tick / 2,
              borderWidth: 1.6,
              borderColor: row.done ? colors.accent : colors.t3,
              backgroundColor: row.done ? colors.accent : 'transparent',
              alignItems: 'center',
              justifyContent: 'center',
            }}>
            {row.done ? <Icon name="tick" small color={colors.ink} /> : null}
          </View>
          <Text style={{ flex: 1, fontSize: 16, color: row.done ? colors.t3 : colors.t1, textDecorationLine: row.done ? 'line-through' : 'none' }}>{row.text}</Text>
        </Press>
      ))}
    </CardShell>
  );
}
