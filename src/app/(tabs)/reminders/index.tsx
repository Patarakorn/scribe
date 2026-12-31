import { areaCount, tileCounts } from '@scribe/shared/reminders';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { CircleButton } from '@/components/circle-button';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { SuggestionCard } from '@/components/reminders/suggestion-card';
import { SuggestionsSheet } from '@/components/reminders/suggestions-sheet';
import { Tiles } from '@/components/reminders/tiles';
import { Screen, ScreenHeader } from '@/components/screen';
import { Caption, LargeTitle, SectionTitle } from '@/components/text';
import { useProfile } from '@/lib/profile';
import { suggestionCards, suggestionStack } from '@/lib/reminders-logic';
import { layout } from '@/lib/tokens';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

/** Reminders home (PRD 6.10): what Scribe suggests, the five lists as tiles, and a list for each Area. */
export default function Reminders() {
  const { colors } = useTheme();
  const { library } = useCapture();
  const { rows, ready, today, openNew, openList, openSuggestion, accept, acceptAll, dismiss, dismissAll } = useRemindersApi();
  const [reviewing, setReviewing] = useState(false);
  const settings = useProfile(useAuth().session?.user.id).data?.settings;

  const items = Object.fromEntries(library.items.map((item) => [item.id, item]));
  // With "Suggest reminders from captures" off, none are offered here either.
  const suggestions = settings?.suggestions_on === false ? [] : suggestionCards(rows, items, today);
  // One card whatever the number: the lists under it stay where they are.
  const stack = suggestionStack(suggestions);
  const nothingDue = ready && !rows.some((row) => row.status === 'open');

  return (
    <Screen>
      <ScreenHeader title={<LargeTitle>Reminders</LargeTitle>} actions={<CircleButton icon="plus" label="New reminder" onPress={() => openNew()} testID="new-reminder" />} />

      {stack ? (
        <SuggestionCard
          key={stack.first.id}
          card={stack.first}
          item={stack.first.itemId ? items[stack.first.itemId] : undefined}
          onAdd={() => accept(stack.first)}
          onEdit={() => openSuggestion(stack.first.id)}
          onDismiss={() => dismiss(stack.first.id)}
          more={stack.moreLabel}
          onMore={() => setReviewing(true)}
        />
      ) : null}

      <Tiles counts={ready ? tileCounts(rows, today) : null} onOpen={openList} />

      {nothingDue ? <Caption style={{ paddingTop: 26, textAlign: 'center', fontSize: 14.5 }}>Nothing due.</Caption> : null}

      {library.areas.length > 0 ? (
        <>
          <SectionTitle>By Area</SectionTitle>
          <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2 }}>
            {library.areas.map((area) => {
              const count = ready ? areaCount(rows, area.id) : null;
              return (
                <Press
                  key={area.id}
                  onPress={() => openList(`area-${area.id}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${area.name}, ${count ?? 0}`}
                  testID={`reminders-area-${area.name.trim().toLowerCase().replace(/\s+/g, '-')}`}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingLeft: 14, paddingRight: 12 }}>
                  <Text style={{ fontSize: 20, width: 28, textAlign: 'center' }}>{area.emoji}</Text>
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 16.5, color: colors.t1 }}>
                    {area.name}
                  </Text>
                  <Text style={{ fontSize: 16, color: colors.t3, fontVariant: ['tabular-nums'] }}>{count ?? ''}</Text>
                  <Icon name="chevRight" small color={colors.t3} />
                </Press>
              );
            })}
          </View>
        </>
      ) : null}
      <Portal>
        <SuggestionsSheet
          open={reviewing && suggestions.length > 0}
          cards={suggestions}
          items={items}
          onAdd={accept}
          onEdit={(card) => {
            // One sheet at a time: the list makes way for the reminder's own sheet.
            setReviewing(false);
            openSuggestion(card.id);
          }}
          onDismiss={dismiss}
          onAddAll={() => {
            setReviewing(false);
            acceptAll(suggestions);
          }}
          onDismissAll={() => {
            setReviewing(false);
            dismissAll(suggestions);
          }}
          onClose={() => setReviewing(false)}
        />
      </Portal>
    </Screen>
  );
}
