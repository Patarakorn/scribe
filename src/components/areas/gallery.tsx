import { rowMetaLine } from '@scribe/shared/files';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';

import { LONG_PRESS_MS } from '@/components/areas/area-card';
import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Picture } from '@/components/save/parts';
import { useThumbUri } from '@/components/thumb';
import { useFrame } from '@/lib/frame';
import type { AreaRow, ItemRow, SaveRow } from '@/lib/library-logic';
import { motion } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

const GAP = 3;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const isVideo = (item: ItemRow) => item.type === 'reel' || item.type === 'video';

function Tile({ item, side, onOpen, onPreview }: { item: ItemRow; side: number; onOpen: () => void; onPreview: () => void }) {
  const { colors } = useTheme();
  const source = useThumbUri(item.id, item.thumb_path);
  return (
    <Press
      onPress={onOpen}
      delayLongPress={LONG_PRESS_MS}
      onLongPress={() => {
        if (process.env.EXPO_OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPreview();
      }}
      accessibilityRole="button"
      accessibilityLabel={item.title ?? 'Save'}
      testID={`tile-${item.id}`}
      style={{ width: side, height: side, backgroundColor: colors.s2 }}>
      {source ? <Image source={source} contentFit="cover" transition={150} accessibilityIgnoresInvertColors style={StyleSheet.absoluteFill} /> : null}
      {isVideo(item) ? (
        <View style={{ position: 'absolute', right: 6, bottom: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="play" size={13} color="#fff" />
        </View>
      ) : null}
    </Press>
  );
}

/** An Area's pictures, three across (PRD 6.4). A tap opens the save; a long press shows it larger first. */
export function Gallery({ rows, onOpen, onPreview }: { rows: readonly SaveRow[]; onOpen: (item: ItemRow) => void; onPreview: (item: ItemRow) => void }) {
  const { colors } = useTheme();
  const window = useWindowDimensions();
  const side = (window.width - GAP * 2) / 3;
  if (rows.length === 0) {
    return <Text style={{ fontSize: 14.5, color: colors.t3, textAlign: 'center', paddingVertical: 44 }}>No pictures here yet.</Text>;
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP, paddingTop: 16 }}>
      {rows.map((row) => (
        <Tile key={row.item.id} item={row.item} side={side} onOpen={() => onOpen(row.item)} onPreview={() => onPreview(row.item)} />
      ))}
    </View>
  );
}

const RISE = FadeInDown.duration(motion.rise.duration)
  .easing(Easing.bezier(...motion.rise.bezier))
  .withInitialValues({ opacity: 0, transform: [{ translateY: motion.rise.distance }] });

/** The card a long press on a picture shows: the picture larger, what it is, and its Areas. */
export function GalleryPreview({ item, areas, onOpen, onClose }: { item: ItemRow; areas: readonly AreaRow[]; onOpen: () => void; onClose: () => void }) {
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  return (
    <View accessibilityViewIsModal onAccessibilityEscape={onClose} style={StyleSheet.absoluteFill}>
      <Animated.View
        entering={reduceMotion ? undefined : FadeIn.duration(motion.fade.duration)}
        exiting={reduceMotion ? undefined : FadeOut.duration(motion.fade.duration)}
        style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.62)' }]}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close preview" testID="preview-close" style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View entering={reduceMotion ? undefined : RISE} style={{ position: 'absolute', left: 34, right: 34, top: frame.top(176) }}>
        <Glass variant="dark" radius={26} testID="gallery-preview" style={{ overflow: 'hidden' }}>
          <Press onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${item.title ?? 'this save'}`} testID="preview-open">
            <Picture bucket={item.original_mime?.startsWith('image/') ? 'originals' : 'derived'} path={item.original_mime?.startsWith('image/') ? item.original_path : item.thumb_path} style={{ height: 310, borderTopLeftRadius: 26, borderTopRightRadius: 26 }} />
          </Press>
          <View style={{ paddingTop: 14, paddingHorizontal: 16, paddingBottom: 16, gap: 3 }}>
            <Text numberOfLines={2} style={{ fontSize: 17, fontWeight: '600', color: colors.t1 }}>
              {item.title}
            </Text>
            <Text style={{ fontSize: 13, color: colors.t3 }}>{rowMetaLine(item, zone())}</Text>
            {areas.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 9 }}>
                {areas.map((area) => (
                  <View key={area.id} style={{ height: 36, paddingHorizontal: 13, borderRadius: 18, backgroundColor: colors.field, justifyContent: 'center' }}>
                    <Text style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>
                      {area.emoji} {area.name}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </Glass>
      </Animated.View>
    </View>
  );
}
