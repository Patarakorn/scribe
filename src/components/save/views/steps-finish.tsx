import { addedToast } from '@scribe/shared/reminders';
import type { FollowAlongData } from '@scribe/shared/understand';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { tabular } from '@/components/save/parts';
import { addAgainReminder } from '@/lib/follow';
import { againAdded, againOffer, againTitle, finishStats, finishTitle, type FollowState } from '@/lib/follow-logic';
import { itemAreaIds } from '@/lib/library-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
/** The toast after adding has two buttons, so it stays a little longer, as after every added reminder. */
const ADDED_TOAST_MS = 5200;

type FinishPageProps = {
  detail: SaveDetail;
  data: FollowAlongData;
  state: FollowState;
  /** The player's clock. The offer counts its days from here. */
  now: number;
  onClose: () => void;
};

/** The last page of the player (PRD 7.3): what was done, how long it took, and the offer to do it again. */
export function FinishPage({ detail, data, state, now, onClose }: FinishPageProps) {
  const { colors } = useTheme();
  const toast = useToast();
  const reminders = useRemindersApi();
  const { library } = useCapture();
  const userId = useAuth().session?.user.id;
  const { item } = detail;

  const offer = againOffer(data.kind, data.total_minutes, new Date(now), zone());
  /** What the person did with the offer on this visit. */
  const [answer, setAnswer] = useState<'added' | 'no' | null>(null);
  // Taken on an earlier visit, it stays taken: the save still has that reminder.
  const added = answer === 'added' || againAdded(detail.reminders, againTitle(item.title));

  const add = () => {
    if (!userId || added) return;
    // The button answers at once, with the tap; it goes back if the reminder could not be kept.
    if (process.env.EXPO_OS === 'ios') void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setAnswer('added');
    void addAgainReminder(userId, item, itemAreaIds(library, item.id), offer).then((result) => {
      if (!result.ok) {
        setAnswer(null);
        toast.show({ text: 'Couldn’t add the reminder. Try again.' });
        return;
      }
      const view = reminders.added(offer.due_date);
      toast.show({
        text: addedToast(offer.due_date, offer.due_time, reminders.today),
        durationMs: ADDED_TOAST_MS,
        actions: [
          {
            label: 'Undo',
            onPress: () =>
              void result.undo().then((ok) => {
                if (ok) setAnswer(null);
                else toast.show({ text: 'Couldn’t undo that. Try again.' });
              }),
          },
          // The player covers every tab, so it steps aside for the list.
          { label: view.label, onPress: () => (onClose(), view.onPress()) },
        ],
      });
    });
  };

  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 44, paddingBottom: 8 }} showsVerticalScrollIndicator={false} alwaysBounceVertical={false} testID="steps-finish">
      <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="tick" size={30} color={colors.ink} />
      </View>
      <Text accessibilityRole="header" style={{ fontSize: 38, fontWeight: '700', letterSpacing: -0.95, color: colors.t1, marginTop: 18, marginBottom: 6 }}>
        {finishTitle(data.kind)}
      </Text>
      <Text style={{ fontSize: 16, color: colors.t3 }}>{item.title}</Text>

      <View style={{ flexDirection: 'row', gap: 12, marginTop: 26 }}>
        {finishStats(data, state, now).map((stat) => (
          <View key={stat.label} style={{ flex: 1, backgroundColor: colors.s1, borderRadius: 18, borderCurve: 'continuous', paddingVertical: 14, paddingHorizontal: 16 }}>
            <Text style={[tabular, { fontSize: 30, fontWeight: '700', letterSpacing: -0.6, color: colors.t1 }]}>{stat.value}</Text>
            <Text style={{ fontSize: 14, color: colors.t3 }}>{stat.label}</Text>
          </View>
        ))}
      </View>

      {answer === 'no' ? null : (
        <Glass radius={layout.card.radius} fades style={{ paddingTop: 14, paddingRight: 8, paddingBottom: 4, paddingLeft: 16, marginTop: 16 }} testID="again-card">
          <Text style={{ fontSize: 16.5, fontWeight: '600', color: colors.t1, paddingRight: 8 }}>{offer.question}</Text>
          <Text style={{ fontSize: 13, color: colors.t3, marginTop: 2 }}>{offer.dateLine}</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 2 }}>
            {added ? null : (
              <Press onPress={() => setAnswer('no')} accessibilityRole="button" accessibilityLabel="Not now" testID="again-not-now" style={{ minHeight: layout.minTouch, paddingHorizontal: 14, justifyContent: 'center' }}>
                <Text style={{ fontSize: 15, fontWeight: '500', color: colors.t2 }}>Not now</Text>
              </Press>
            )}
            <Press
              onPress={add}
              disabled={added}
              accessibilityRole="button"
              accessibilityLabel={added ? 'Added' : 'Add'}
              accessibilityState={{ disabled: added }}
              testID="again-add"
              style={{ minHeight: layout.minTouch, paddingHorizontal: 14, justifyContent: 'center' }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: added ? colors.t3 : colors.t1 }}>{added ? 'Added' : 'Add'}</Text>
            </Press>
          </View>
        </Glass>
      )}
    </ScrollView>
  );
}
