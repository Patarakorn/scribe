import { ScrollView, Text, useWindowDimensions, View } from 'react-native';

import { Press } from '@/components/press';
import { Sheet, SheetTitle } from '@/components/sheet';
import type { AreaRow } from '@/lib/library-logic';
import { useTheme } from '@/providers/theme';

const slug = (name: string) => name.trim().toLowerCase().replace(/\s+/g, '-');

type Props = { open: boolean; title: string; areas: readonly AreaRow[]; onPick: (area: AreaRow) => void; onClose: () => void };

/** Which Area the saves picked go to (M17): every Area but the one they are in, in the order of the Areas screen. */
export function AreaPicker({ open, title, areas, onPick, onClose }: Props) {
  const { colors } = useTheme();
  const tall = useWindowDimensions().height * 0.55;
  const listed = [...areas].sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
  return (
    <Sheet open={open} onClose={onClose} testID="area-picker" style={{ paddingTop: 22, paddingHorizontal: 16, paddingBottom: 18 }}>
      <SheetTitle>{title}</SheetTitle>
      {listed.length === 0 ? (
        <Text style={{ fontSize: 15, color: colors.t3, paddingHorizontal: 4, paddingVertical: 12 }}>There is no other Area yet. New Area makes one.</Text>
      ) : (
        <ScrollView style={{ maxHeight: tall, marginTop: 6 }} showsVerticalScrollIndicator={false}>
          <View style={{ backgroundColor: colors.s2, borderRadius: 14, borderCurve: 'continuous' }}>
            {listed.map((area, index) => (
              <Press
                key={area.id}
                haptic
                onPress={() => onPick(area)}
                accessibilityRole="button"
                accessibilityLabel={`Move to ${area.name}`}
                testID={`pick-area-${slug(area.name)}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingHorizontal: 16, borderTopWidth: index === 0 ? 0 : 0.5, borderTopColor: colors.line }}>
                <Text style={{ fontSize: 20 }}>{area.emoji}</Text>
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 16.5, color: colors.t1 }}>
                  {area.name}
                </Text>
              </Press>
            ))}
          </View>
        </ScrollView>
      )}
    </Sheet>
  );
}
