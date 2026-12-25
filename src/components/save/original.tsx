import { originalLabel, storedName } from '@scribe/shared/files';
import { StyleSheet, Text, View } from 'react-native';

import { Glass } from '@/components/glass';
import { Icon } from '@/components/icon';
import { Press } from '@/components/press';
import { Label, Picture, tabular } from '@/components/save/parts';
import { typeIcon } from '@/lib/capture-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Where a save's picture is kept: the saved image itself, else the picture that leads its article, else its thumbnail. */
export function savePicture(detail: SaveDetail): { bucket: 'originals' | 'derived'; path: string } | null {
  const { item } = detail;
  if (item.original_path && item.original_mime?.startsWith('image/')) return { bucket: 'originals', path: item.original_path };
  if (item.article?.hero?.path) return { bucket: 'originals', path: item.article.hero.path };
  return item.thumb_path ? { bucket: 'derived', path: item.thumb_path } : null;
}

/**
 * What was saved, under the article (PRD 6.5). A picture, document, note or chat opens full screen.
 * A video shows its poster and chapters; playing it arrives with links (M5).
 */
export function Original({ detail, onOpen }: { detail: SaveDetail; onOpen: () => void }) {
  const { colors } = useTheme();
  const { item } = detail;
  const picture = savePicture(detail);
  const card = { backgroundColor: colors.s1, borderRadius: 22, borderCurve: 'continuous' as const, overflow: 'hidden' as const };

  if (item.type === 'reel' || item.type === 'video') {
    const marks = item.article?.marks ?? [];
    return (
      <View style={{ marginTop: 38 }}>
        <Label>Original</Label>
        <View style={card} testID="original-video">
          <View style={{ height: item.type === 'reel' ? 250 : 196, backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            {picture ? <Picture bucket={picture.bucket} path={picture.path} style={StyleSheet.absoluteFill} /> : null}
            <Glass radius={30} accessible accessibilityRole="button" accessibilityLabel="Play or pause" accessibilityState={{ disabled: true }} style={{ width: 60, height: 60, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="play" size={26} color={colors.t1} />
            </Glass>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 12, paddingBottom: marks.length > 0 ? 4 : 14 }}>
            <Text style={[tabular, { fontSize: 12.5, color: colors.t2 }]}>0:00</Text>
            <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.s3 }} />
          </View>
          {marks.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 14 }}>
              {marks.map((mark) => (
                <View key={`${mark.time}-${mark.label}`} style={{ height: 32, paddingHorizontal: 11, borderRadius: 16, backgroundColor: colors.s3, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[tabular, { fontSize: 13, color: colors.t2 }]}>{clock(mark.time)}</Text>
                  <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t1 }}>
                    {mark.label}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  const title = originalLabel(item, zone());
  return (
    <View style={{ marginTop: 38 }}>
      <Label>Original</Label>
      <Press
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Open ${title} full screen`}
        testID="original-open"
        style={[card, { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10, paddingLeft: 10, paddingRight: 14 }]}>
        {picture ? (
          <Picture bucket={picture.bucket} path={picture.path} position="top left" style={{ width: 66, height: 88, borderRadius: 10 }} />
        ) : (
          <View style={{ width: 52, height: 52, borderRadius: 12, borderCurve: 'continuous', backgroundColor: colors.s2, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={typeIcon(item.type)} color={colors.t2} />
          </View>
        )}
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
            {title}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {storedName(item, zone())}
          </Text>
        </View>
        <Icon name="out" size={20} color={colors.t3} />
      </Press>
    </View>
  );
}
