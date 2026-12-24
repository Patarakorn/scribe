import { Text, View } from 'react-native';

import { Press } from '@/components/press';
import { Kicker, saveSourceLine } from '@/components/save/article';
import { AreaChips } from '@/components/save/footer';
import { savePicture } from '@/components/save/original';
import { Picture } from '@/components/save/parts';
import { serif } from '@/lib/fonts';
import type { AreaRow } from '@/lib/library-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';

/** A photo kept as it is (PRD 7.9): the picture, what it is called, and its Areas. Nothing was written about it. */
export function MediaView({ detail, areas, onOpenOriginal }: { detail: SaveDetail; areas: readonly AreaRow[]; onOpenOriginal: () => void }) {
  const { colors } = useTheme();
  const picture = savePicture(detail);
  return (
    <View testID="media-view">
      <Press onPress={onOpenOriginal} brighten={false} accessibilityRole="imagebutton" accessibilityLabel="Open full screen" testID="media-open">
        <Picture bucket={picture?.bucket ?? 'originals'} path={picture?.path} style={{ height: 480 }} />
      </Press>
      <View style={{ paddingVertical: 22, paddingHorizontal: 24 }}>
        <Kicker detail={detail} areas={areas} />
        <Text accessibilityRole="header" style={{ fontFamily: serif.medium, fontSize: 29, lineHeight: 32.5, letterSpacing: -0.35, color: colors.t1, marginTop: 10, marginBottom: 8 }}>
          {detail.item.title}
        </Text>
        <Text style={{ fontSize: 14.5, lineHeight: 21.75, color: colors.t3, marginBottom: 18 }}>{saveSourceLine(detail)}</Text>
        <AreaChips itemId={detail.item.id} />
      </View>
    </View>
  );
}
