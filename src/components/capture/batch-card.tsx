import { Image } from 'expo-image';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { CARD_RADIUS, CardAction, CardRise } from '@/components/capture/review-card';
import { Chip, chipTestID } from '@/components/chip';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Shimmer } from '@/components/shimmer';
import { batchChips, batchStack, batchSubtitle, batchTitle } from '@/lib/batch-logic';
import { useFrame } from '@/lib/frame';
import { itemAreaIds } from '@/lib/library-logic';
import { layout, motion } from '@/lib/tokens';
import { useCapture } from '@/providers/capture';
import { useTheme } from '@/providers/theme';

/** The ring that separates the stacked pictures: the card's own colour. */
const STACK_RING = '#292622';
const HEADER_HEIGHT = 58;

/**
 * One card for several pictures saved together (PRD 6.2): how many, where they went, and, opened,
 * a row for each with its Areas. Undo removes them all.
 */
export function BatchCard({ lift }: { lift: number }) {
  const { colors, reduceMotion } = useTheme();
  const { batch, library, waiting, holdBatch, toggleBatch, moveBatchItem, finishBatch, undoBatch } = useCapture();
  const frame = useFrame();
  const window = useWindowDimensions();
  if (!batch) return null;

  const rows = batch.itemIds.map((id, index) => {
    const item = library.items.find((entry) => entry.id === id);
    const queued = waiting.find((entry) => entry.id === id);
    return {
      id,
      uri: batch.thumbs[index],
      areaIds: queued ? queued.areaIds : itemAreaIds(library, id),
      title: item?.status === 'failed' ? 'Couldn’t read this' : (item?.title ?? 'Reading…'),
    };
  });
  const subtitle = batchSubtitle(
    rows.map((row) => row.areaIds),
    library.areas,
    batch.offline,
  );
  const maxHeight = Math.min(590, window.height - frame.bottom(lift) - frame.top(70));

  return (
    <CardRise key={batch.itemIds[0]}>
      <Glass variant="dark" radius={CARD_RADIUS} onTouchStart={holdBatch} testID="batch-card" style={{ paddingVertical: 6, paddingRight: 6, paddingLeft: 14, maxHeight }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: HEADER_HEIGHT }}>
          <Press
            onPress={toggleBatch}
            accessibilityRole="button"
            accessibilityLabel={batchTitle(rows.length, batch.noun, batch.offline)}
            accessibilityValue={{ text: subtitle }}
            accessibilityState={{ expanded: batch.open }}
            testID="batch-toggle"
            style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: layout.minTouch }}>
            <View style={{ flexDirection: 'row' }}>
              {batchStack(batch.thumbs).map((picture, index) => (
                // The ring is its own view: a shadow on the picture itself is clipped with its corners.
                <View key={`${picture.uri}:${index}`} style={{ width: 40, height: 40, marginLeft: picture.offset }}>
                  <View style={{ position: 'absolute', top: -2, right: -2, bottom: -2, left: -2, borderRadius: 12, borderCurve: 'continuous', backgroundColor: STACK_RING }} />
                  <Image source={{ uri: picture.uri }} contentFit="cover" style={{ width: 40, height: 40, borderRadius: 10, borderCurve: 'continuous', backgroundColor: colors.s2 }} />
                </View>
              ))}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
                {batchTitle(rows.length, batch.noun, batch.offline)}
              </Text>
              {subtitle ? (
                <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
                  {subtitle}
                </Text>
              ) : (
                // Scribe has not said yet where they go.
                <Shimmer style={{ width: 132, height: 10, borderRadius: 5, marginTop: 5, marginBottom: 3 }} />
              )}
            </View>
            <Animated.View style={{ transform: [{ rotate: batch.open ? '180deg' : '0deg' }], transitionProperty: 'transform', transitionDuration: reduceMotion ? 0 : 200, transitionTimingFunction: 'ease-out' }}>
              <Icon name="chevDown" small color={colors.t3} />
            </Animated.View>
          </Press>
          <CardAction label="Undo" size={14.5} padding={12} onPress={undoBatch} testID="batch-undo" />
        </View>

        {batch.open ? (
          <Animated.View entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)} style={{ flexShrink: 1 }}>
            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: 6, paddingBottom: 2, gap: 12 }}>
              {rows.map((row, index) => (
                <View key={row.id} testID={`batch-row-${index}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Image source={{ uri: row.uri }} contentFit="cover" style={{ width: 52, height: 52, borderRadius: 12, backgroundColor: colors.s2 }} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontSize: 14.5, fontWeight: '600', color: colors.t1 }}>
                      {row.title}
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 6 }} contentContainerStyle={{ gap: 6, paddingRight: 8 }}>
                      {batchChips(row.areaIds, library.areas).map((chip) => (
                        <Chip
                          key={chip.areaId}
                          size="small"
                          label={chip.label}
                          on={chip.on}
                          onPress={() => moveBatchItem(row.id, chip.areaId)}
                          testID={`${chipTestID(library.areas.find((area) => area.id === chip.areaId)?.name ?? chip.areaId)}-${index}`}
                        />
                      ))}
                    </ScrollView>
                  </View>
                </View>
              ))}
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', paddingRight: 2 }}>
                <CardAction label="Done" onPress={finishBatch} testID="batch-done" />
              </View>
            </ScrollView>
          </Animated.View>
        ) : null}
      </Glass>
    </CardRise>
  );
}
