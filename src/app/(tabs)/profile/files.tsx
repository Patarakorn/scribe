import { FILE_KINDS, fileKindLabel, fileMeta, filesCount, storedName } from '@scribe/shared/files';
import { shortDate } from '@scribe/shared/dates';
import { typeLabel } from '@scribe/shared/items';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Chip } from '@/components/chip';
import { CircleButton } from '@/components/circle-button';
import { EdgeFade } from '@/components/edge-fade';
import { Icon } from '@/components/icon';
import { Portal } from '@/components/portal';
import { Press } from '@/components/press';
import { useDeleteSave } from '@/components/save/actions';
import { Viewer } from '@/components/save/viewer';
import { closeOpenRow, rowPress, SwipeRow } from '@/components/swipe-row';
import { LargeTitle } from '@/components/text';
import { Thumb } from '@/components/thumb';
import { useFrame } from '@/lib/frame';
import { fileRows, type FileFilter, type FileRow } from '@/lib/library-logic';
import { REFLOW } from '@/lib/motion';
import { useCapture } from '@/providers/capture';
import { useRecordingId } from '@/providers/recorder';
import { useTheme } from '@/providers/theme';

const SIDE = 20;
const FILTERS: readonly FileFilter[] = ['all', ...FILE_KINDS];
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const isFilter = (value: unknown): value is FileFilter => FILTERS.includes(value as FileFilter);

function Row({ row, onOpen }: { row: FileRow; onOpen?: () => void }) {
  const { colors } = useTheme();
  const { item } = row;
  // A recording goes by the title the person gave it, and says so while it is still being made.
  const name = item.type === 'recording' && item.title?.trim() ? item.title.trim() : storedName(item, zone());
  const meta = row.kind === 'recording' ? 'Recording…' : fileMeta(item, row.areaNames, zone());
  return (
    <Press
      onPress={onOpen}
      disabled={!onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${meta}`}
      testID={`file-${item.id}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingVertical: 8, paddingHorizontal: SIDE, backgroundColor: colors.bg }}>
      <Thumb item={item} size={52} radius={12} icon={row.kind === 'failed' ? 'warn' : undefined} iconColor={row.kind === 'failed' ? colors.red : undefined} />
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text numberOfLines={1} style={{ fontSize: 15.5, fontWeight: '600', color: colors.t1 }}>
          {name}
        </Text>
        <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
          {meta}
        </Text>
      </View>
      {onOpen ? <Icon name="out" size={20} color={colors.t3} /> : null}
    </Press>
  );
}

/** Files (PRD 6.11): every original the person saved, newest first, whether or not it shows in an Area. */
export default function Files() {
  const params = useLocalSearchParams<{ kind?: string }>();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { library, libraryReady, openRecorder } = useCapture();
  const recordingId = useRecordingId();
  const deleteSave = useDeleteSave();
  const [filter, setFilter] = useState<FileFilter>(isFilter(params.kind) ? params.kind : 'all');
  const [viewing, setViewing] = useState<string | null>(null);

  const rows = fileRows(library, filter);
  const viewed = viewing ? library.items.find((item) => item.id === viewing) : undefined;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/profile'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.FlatList
        data={rows}
        keyExtractor={(row) => row.item.id}
        onScrollBeginDrag={closeOpenRow}
        showsVerticalScrollIndicator={false}
        itemLayoutAnimation={reduceMotion ? undefined : REFLOW}
        contentContainerStyle={{ paddingTop: frame.top(112), paddingBottom: frame.bottom(130) }}
        ListHeaderComponent={
          <View>
            <View style={{ paddingHorizontal: SIDE }}>
              <LargeTitle>Files</LargeTitle>
              <Text style={{ fontSize: 14, color: colors.t3, marginTop: 3 }} testID="files-count">
                {libraryReady ? filesCount(rows.length) : ' '}
              </Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingTop: 16, paddingHorizontal: SIDE, paddingBottom: 6 }}>
              {FILTERS.map((entry) => (
                <Chip key={entry} label={entry === 'all' ? 'All' : fileKindLabel(entry)} on={entry === filter} onPress={() => setFilter(entry)} testID={`files-filter-${entry}`} />
              ))}
            </ScrollView>
          </View>
        }
        ListEmptyComponent={libraryReady ? <Text style={{ fontSize: 14.5, color: colors.t3, paddingVertical: 26, paddingHorizontal: SIDE }}>Nothing of this kind yet.</Text> : undefined}
        renderItem={({ item: row }) => (
          // A page of a save is not deleted from under it (M14): it goes with its save, or after it has been taken out.
          <SwipeRow label="Delete" enabled={row.kind !== 'reading' && row.kind !== 'recording' && !row.page} onAction={() => deleteSave(row.item.id)} testID={`file-swipe-${row.item.id}`}>
            <Row row={row} onOpen={row.kind === 'ready' ? rowPress(() => setViewing(row.item.id)) : row.item.id === recordingId ? rowPress(openRecorder) : undefined} />
          </SwipeRow>
        )}
      />
      <EdgeFade edge="top" height={frame.top(112)} />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <View style={{ position: 'absolute', top: frame.top(54), left: 16 }}>
        <CircleButton icon="chevLeft" label="Back to Profile" onPress={back} testID="files-back" />
      </View>
      {viewed ? (
        <Portal>
          <Viewer
            itemId={viewed.id}
            title={storedName(viewed, zone())}
            meta={`${typeLabel(viewed.type)}, added ${shortDate(new Date(viewed.captured_at), zone())}`}
            onClose={() => setViewing(null)}
          />
        </Portal>
      ) : null}
    </View>
  );
}
