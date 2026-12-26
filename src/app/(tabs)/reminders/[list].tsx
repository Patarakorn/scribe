import { isListView, listFor, type ListView, type ReminderRow as Reminder } from '@scribe/shared/reminders';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { ReminderRow } from '@/components/reminders/reminder-row';
import { closeOpenRow } from '@/components/swipe-row';
import { LargeTitle } from '@/components/text';
import { useFrame } from '@/lib/frame';
import { typography } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useRemindersApi } from '@/providers/reminders';
import { useTheme } from '@/providers/theme';

const SIDE = 20;

type Entry = { key: string; label: string } | { key: string; row: Reminder };

/** One list of reminders (PRD 6.10): Today, Scheduled, All, Flagged, Completed, or an Area's. */
export default function RemindersList() {
  const params = useLocalSearchParams<{ list?: string }>();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { library, libraryReady } = useCapture();
  const { rows, ready, today, openNew } = useRemindersApi();

  const view = isListView(params.list) ? (params.list as ListView) : null;
  const areaId = view?.startsWith('area-') ? view.slice('area-'.length) : null;
  const area = areaId ? library.areas.find((entry) => entry.id === areaId) : undefined;
  // A name that is no list, or an Area that is gone.
  if (!view || (areaId && libraryReady && !area)) return <Redirect href="/reminders" />;

  const list = listFor(view, rows, today, area ? `${area.emoji} ${area.name}`.trim() : '');
  const entries: Entry[] = list.groups.flatMap((group) => [...(group.label ? [{ key: `label:${group.label}`, label: group.label }] : []), ...group.rows.map((row) => ({ key: row.id, row }))]);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/reminders'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.FlatList
        data={entries}
        keyExtractor={(entry) => entry.key}
        onScrollBeginDrag={closeOpenRow}
        showsVerticalScrollIndicator={false}
        itemLayoutAnimation={reduceMotion ? undefined : LinearTransition.duration(280)}
        contentContainerStyle={{ paddingTop: frame.top(112), paddingBottom: frame.bottom(130) }}
        ListHeaderComponent={
          <View style={{ paddingHorizontal: SIDE, paddingBottom: 8 }}>
            <LargeTitle testID="reminders-list-title">{list.title}</LargeTitle>
            <Text testID="reminders-list-count" style={{ fontSize: 14, color: colors.t3, marginTop: 3 }}>
              {ready ? list.sub : ' '}
            </Text>
          </View>
        }
        ListEmptyComponent={ready ? <Text style={{ fontSize: 14.5, color: colors.t3, paddingTop: 22, paddingBottom: 8, paddingHorizontal: SIDE }}>Nothing here.</Text> : undefined}
        renderItem={({ item: entry }) =>
          'row' in entry ? (
            <ReminderRow row={entry.row} />
          ) : (
            <Text accessibilityRole="header" style={[typography.label, { color: colors.t3, marginTop: 20, marginBottom: 2, paddingHorizontal: SIDE }]}>
              {entry.label}
            </Text>
          )
        }
      />
      <EdgeFade edge="top" height={frame.top(112)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Reminders" onPress={back} testID="reminders-back" />
      </View>
      <View style={{ position: 'absolute', top: frame.top(54), right: 16 }}>
        <CircleButton icon="plus" label="New reminder" onPress={() => openNew({ areaIds: areaId ? [areaId] : undefined, flagged: view === 'flagged' })} testID="list-new-reminder" />
      </View>
    </View>
  );
}
