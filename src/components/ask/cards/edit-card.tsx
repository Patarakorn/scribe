import type { EditCard as EditCardData } from '@scribe/shared/ask';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { CardShell } from '@/components/ask/cards/shell';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { SaveLink } from '@/components/zoom-link';
import { undoEdit, useRevision } from '@/lib/ask';
import { editCardUndone, undoOffered, undoToast, type UndoOutcome } from '@/lib/edit-card-logic';
import { saveKey } from '@/lib/library';
import { queryClient } from '@/lib/query';
import { layout, typography } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

/**
 * A save Ask edited from what the person said (M18). The change is in already: the card names
 * the save and what changed, opens it, and Undo puts back the words it had before. Whether it was
 * undone is read from the revision, so the card says "Undone" when the conversation is opened again.
 */
export function EditCard({ card }: { card: EditCardData }) {
  const { colors } = useTheme();
  const toast = useToast();
  const revision = useRevision(card.revision_id);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<UndoOutcome | null>(null);
  const undone = editCardUndone(card, revision.data);

  // The save changed under any copy of it the phone keeps: Open reads it afresh, also when the live feed is behind.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: saveKey(card.item_id) });
  }, [card.item_id]);

  const undo = async () => {
    if (busy) return;
    setBusy(true);
    const outcome = await undoEdit(card);
    setBusy(false);
    if (outcome !== 'undone') setRefused(outcome);
    const message = undoToast(outcome);
    if (message) toast.show(message);
  };

  const action = { minHeight: layout.minTouch, paddingHorizontal: 8, justifyContent: 'center' as const };

  return (
    <CardShell testID="card-edit" style={{ paddingTop: 12, paddingLeft: 16, paddingRight: 8, paddingBottom: 4, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingRight: 8 }}>
        <Icon name="pencil" small color={colors.t3} />
        <Text style={[typography.label, { color: colors.t3 }]}>{undone ? 'Undone' : 'Edited'}</Text>
      </View>
      <Text numberOfLines={2} style={{ fontSize: 15.5, fontWeight: '600', lineHeight: 19.5, color: undone ? colors.t3 : colors.t1, paddingRight: 8 }} testID="edit-title">
        {card.title}
      </Text>
      <Text numberOfLines={2} style={{ fontSize: 13, color: colors.t3, paddingRight: 8 }} testID="edit-summary">
        {card.summary}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 }}>
        <SaveLink id={card.item_id}>
          <Press accessibilityRole="button" accessibilityLabel={`Open ${card.title}`} testID="edit-open" style={action}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>Open</Text>
          </Press>
        </SaveLink>
        {undone ? (
          <View style={action} testID="edit-undone">
            <Text style={{ fontSize: 14.5, color: colors.t3 }}>Undone</Text>
          </View>
        ) : undoOffered(undone, refused) ? (
          <Press
            haptic
            onPress={() => void undo()}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Undo"
            accessibilityHint="Puts back what the save said before"
            accessibilityState={{ disabled: busy }}
            testID="edit-undo"
            style={[action, { opacity: busy ? 0.5 : 1 }]}>
            <Text style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>Undo</Text>
          </Press>
        ) : null}
      </View>
    </CardShell>
  );
}
